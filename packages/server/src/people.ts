// Who lives here and how they get in: a password, a session for each device,
// and links that work once. Only fingerprints of secrets are saved.
import { randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto"
import { saying, Told, type Saying } from "@fenir/protocol"
import { Refused } from "./commands.ts"
import { typedCode, WrongCode } from "./pairing.ts"
import { fingerprint, newSecret, NotFound, transaction, type Role, type Server } from "./storage.ts"

const hour = 3600_000, day = 24 * hour
const sessionMs = 90 * day, inviteMs = 7 * day, resetMs = hour
const freeTries = 5, longestWaitMs = 60_000

export type Session = { id: string; person: string }
/** `phone`: the key it was tied to. */
export type Ended = Session & { phone: string | null }
export type SignedIn = { session: Session; secret: string }
export type Person = { id: string; name: string; role: Role }
export type Device = { id: string; device: string; created: number; seen: number }
export type Invite = { id: string; name: string; role: Role; expires: number }

/** The same for a wrong name. */
export class WrongPassword extends Told {
  constructor(said = "The name or password is wrong.") { super(said) }
}
/** What was sent can't be used. */
export class Unsuitable extends Told {}
export class TooSoon extends Told {
  readonly seconds: number
  /** `text`: says when to try again, with {seconds}. */
  constructor(ms: number, text: string) {
    const seconds = Math.ceil(ms / 1000)
    super(saying(text, { seconds }))
    this.seconds = seconds
  }
}

export interface People {
  /** Printed at start while no owner has a password. New at every start. */
  setUpCode(): string | undefined
  /** Makes the owner, or gives an owner without a password a name and one. */
  setUp(code: string, name: string, password: string, device: string, phone?: string): Promise<SignedIn>
  signIn(name: string, password: string, device: string, phone?: string): Promise<SignedIn>
  /** `phone`: the key of the phone that shows it, if it came by iroh. The first one a session comes from that way is the only one from then on. At an address nobody shows a key, and a phone that goes on there keeps its session. */
  check(secret: string, phone?: string): Session | undefined
  /** Whether someone is signed in on the phone with this key. */
  knows(phone: string): boolean
  /** Whether an app that is signed in, or an invitation, may still go by another relay than this one. */
  behind(relay: string | null): boolean
  sessions(person: string): Device[]
  /** Whose session this is, as long as they are signed in with it. */
  personOf(session: string): string | undefined
  end(person: string, session: string): void
  /** Ends every other session of that person. */
  changePassword(s: Session, now: string, next: string): Promise<void>
  all(): Person[]
  invite(owner: string, name: string, role: "member" | "guest"): { id: string; code: string; expires: number }
  invites(owner: string): Invite[]
  withdraw(owner: string, invite: string): void
  /** A code for `join` that sets this person's password. For the server's own command, never for the app. */
  reset(person: string): string
  /** What a code is for, without using it. `by`: who invited. */
  look(code: string): { kind: "invite"; name: string; by: string } | { kind: "reset"; name: string }
  /** The code is an invite, or one from `reset`. Then it sets that person's password and makes nobody. */
  join(code: string, password: string, device: string, phone?: string): Promise<SignedIn>
  /** Called with each session that ends, however it ended. */
  onEnd(f: (s: Ended) => void): void
  /** Called once the owner is there. */
  onSetUp(f: (owner: string) => void): void
}

/** Two names that a person would call the same. */
export const plain = (name: string) => name.trim().normalize("NFC").toLowerCase()

const badName = saying("The name needs 1 to 100 characters on one line."), badDevice = saying("The device's name needs 1 to 100 characters on one line.")
function label(x: string, no: Saying): string {
  const name = x.trim().normalize("NFC")
  if (!name || name.length > 100 || /\p{Cc}/u.test(name)) throw new Unsuitable(no)
  return name
}
function suitable(password: string): void {
  if (password.length < 10 || password.length > 1000) throw new Unsuitable("A password needs at least 10 characters, and at most 1,000.")
}

/** Working out a password takes 128 MB, so two at a time, and only so many wait. */
function openPasswords() {
  const atOnce = 2, mostWaiting = 20
  const cost = { N: 2 ** 17, r: 8, p: 1 }
  let running = 0
  const waiting: (() => void)[] = []

  async function work(password: string, salt: Buffer, { N, r, p }: typeof cost): Promise<Buffer> {
    if (running === atOnce) await new Promise<void>((go) => waiting.push(go))
    else running++
    try {
      return await new Promise((resolve, reject) => scrypt(password.normalize("NFC"), salt, 32, { N, r, p, maxmem: 256 * N * r }, (e, key) => (e ? reject(e) : resolve(key))))
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }
  const nobody = randomBytes(16)
  return {
    /** Throws if too many wait already. */
    room(): void {
      if (waiting.length >= mostWaiting) throw new TooSoon(5000, "Too many people are signing in at once. Try again in {seconds, plural, one {# second} other {# seconds}}.")
    },
    async hash(password: string): Promise<string> {
      const salt = randomBytes(16), key = await work(password, salt, cost)
      return ["scrypt", cost.N, cost.r, cost.p, salt.toString("base64"), key.toString("base64")].join("$")
    },
    /** Takes as long when there is nothing to compare with. */
    async matches(password: string, saved: string | undefined): Promise<boolean> {
      if (!saved) { await work(password, nobody, cost); return false }
      const [, N, r, p, salt, key] = saved.split("$"), want = Buffer.from(key!, "base64")
      return timingSafeEqual(await work(password, Buffer.from(salt!, "base64"), { N: Number(N), r: Number(r), p: Number(p) }), want)
    },
  }
}

export function openPeople(server: Server, now: () => number = Date.now): People {
  const { db } = server
  const passwords = openPasswords()
  const code = typedCode(12) // for as long as this server runs
  const listeners: ((s: Ended) => void)[] = [], whenSetUp: ((owner: string) => void)[] = []
  /** Wrong tries by a name's fingerprint, also of people who don't exist. A name can be as long as a request. */
  const wrong = new Map<string, { tries: number; until: number }>()

  const rows = () => db.prepare("SELECT id, name, role, password FROM people ORDER BY rowid").all() as (Person & { password: string | null })[]
  const passwordOf = (person: string) => db.prepare("SELECT password FROM people WHERE id = ?").get(person)?.password as string | null | undefined
  const ready = () => db.prepare("SELECT 1 FROM people WHERE role = 'owner' AND password IS NOT NULL").get() !== undefined
  const badLink = () => new WrongCode("This link was used, withdrawn or has expired. Ask for a new one.")

  const typed = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "")
  const inviteOf = (code: string) => db.prepare("SELECT id, name, role FROM invites WHERE fingerprint = ? AND expires > ?").get(fingerprint(code), now()) as Omit<Invite, "expires"> | undefined
  const forgotOf = (code: string) => db.prepare("SELECT person FROM resets WHERE fingerprint = ? AND expires > ?").get(fingerprint(typed(code)), now())?.person as string | undefined

  function mustOwn(person: string): void {
    if (db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role !== "owner") throw new Refused("Only the owner can invite people.")
  }
  function mustBeFree(name: string, except?: string): void {
    if (rows().some((p) => p.id !== except && plain(p.name) === plain(name))) throw new Refused(saying("Someone here is already called {name}.", { name }))
  }

  const drop = (where: string, ...values: (string | number)[]) => db.prepare(`DELETE FROM sessions WHERE ${where} RETURNING id, person, phone`).all(...values) as Ended[]
  /** Only after they are gone for good. */
  const tell = (gone: Ended[]) => { for (const { id, person, phone } of gone) for (const f of listeners) f({ id, person, phone }) }
  function ending(where: string, ...values: (string | number)[]): number {
    const gone = drop(where, ...values)
    tell(gone)
    return gone.length
  }

  function start(person: string, device: string, phone?: string): SignedIn {
    const id = randomUUID(), secret = newSecret()
    db.prepare("INSERT INTO sessions (id, person, fingerprint, device, created, seen, phone) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, person, fingerprint(secret), device, now(), now(), phone ?? null)
    return { session: { id, person }, secret }
  }
  function setPassword(person: string, hashed: string): void {
    db.prepare("UPDATE people SET password = ? WHERE id = ?").run(hashed, person)
    // A code that was made before could undo this.
    db.prepare("DELETE FROM resets WHERE person = ?").run(person)
  }

  /**
   * Whose password this is, among those who might be meant. A try counts before it is worked
   * out, so many at once get no more tries than one after the other.
   */
  async function whose(name: string, password: string, meant: { id: string; password: string | null }[]): Promise<{ id: string; password: string }> {
    const key = fingerprint(plain(name)), before = wrong.get(key)
    if (before && now() < before.until) throw new TooSoon(before.until - now(), "Too many wrong passwords. Try again in {seconds, plural, one {# second} other {# seconds}}.")
    passwords.room()
    const tries = (before?.tries ?? 0) + 1
    wrong.delete(key) // so that the newest is last
    const until = () => (tries < freeTries ? 0 : now() + Math.min(1000 * 2 ** (tries - freeTries), longestWaitMs))
    const counted = { tries, until: until() }
    wrong.set(key, counted)
    if (wrong.size > 10_000) wrong.delete(wrong.keys().next().value!)

    const able = meant.filter((p) => p.password !== null) as { id: string; password: string }[], found: typeof able = []
    if (password.length > 1000) password = ""
    if (!able.length) await passwords.matches(password, undefined)
    for (const p of able) if (await passwords.matches(password, p.password)) found.push(p)
    // Stage 1 let two people have one name. With one password too, there is no telling whose space to open.
    if (found.length !== 1) {
      counted.until = until() // the wait starts now that they hear of it
      throw new WrongPassword()
    }
    wrong.delete(key)
    return found[0]!
  }

  return {
    setUpCode: () => (ready() ? undefined : code),

    async setUp(given, name, password, device, phone) {
      const check = () => {
        if (ready() || fingerprint(given.trim().toUpperCase()) !== fingerprint(code)) throw new WrongCode("This code is wrong or was used. The server shows a new one each time it starts.")
      }
      check()
      name = label(name, badName)
      device = label(device, badDevice)
      suitable(password)
      const owner = () => rows().find((p) => p.role === "owner")
      mustBeFree(name, owner()?.id)
      passwords.room()
      const hashed = await passwords.hash(password)
      check()
      const old = owner()
      let made: SignedIn
      const finish = (id: string) => { setPassword(id, hashed); made = start(id, device, phone) }
      if (!old) server.addPerson(name, "owner", finish)
      else transaction(db, () => {
        db.prepare("UPDATE people SET name = ? WHERE id = ?").run(name, old.id)
        db.prepare("UPDATE spaces SET name = ? WHERE id = ?").run(name, server.personalSpace(old.id))
        finish(old.id)
      })
      for (const f of whenSetUp) f(made!.session.person)
      return made!
    },

    async signIn(name, password, device, phone) {
      device = label(device, badDevice)
      const p = await whose(name, password, rows().filter((p) => plain(p.name) === plain(name)))
      // It may have been changed while this was worked out.
      if (passwordOf(p.id) !== p.password) throw new WrongPassword()
      return start(p.id, device, phone)
    },

    knows: (phone) => db.prepare("SELECT 1 FROM sessions WHERE phone = ? AND seen > ?").get(phone, now() - sessionMs) !== undefined,
    behind: (relay) => db.prepare("SELECT 1 FROM sessions WHERE (phone IS NOT NULL OR told IS NOT NULL) AND told IS NOT ? AND seen > ?").get(relay, now() - sessionMs) !== undefined || db.prepare("SELECT 1 FROM invites WHERE expires > ?").get(now()) !== undefined,
    check(secret, phone) {
      const s = db.prepare("SELECT id, person, seen, phone FROM sessions WHERE fingerprint = ?").get(fingerprint(secret)) as (Ended & { seen: number }) | undefined
      if (!s) return undefined
      if (now() - s.seen >= sessionMs) { ending("id = ?", s.id); return undefined }
      if (phone !== undefined && s.phone !== phone && !db.prepare("UPDATE sessions SET phone = ? WHERE id = ? AND phone IS NULL").run(phone, s.id).changes) return undefined
      if (now() - s.seen >= hour) db.prepare("UPDATE sessions SET seen = ? WHERE id = ?").run(now(), s.id)
      return { id: s.id, person: s.person }
    },
    personOf: (session) => db.prepare("SELECT person FROM sessions WHERE id = ?").get(session)?.person as string | undefined,
    sessions(person) {
      ending("seen <= ?", now() - sessionMs)
      return db.prepare("SELECT id, device, created, seen FROM sessions WHERE person = ? ORDER BY created, rowid").all(person) as Device[]
    },
    end(person, session) {
      if (!ending("id = ? AND person = ?", session, person)) throw new NotFound()
    },

    async changePassword(s, given, next) {
      suitable(next)
      const p = rows().find((p) => p.id === s.person)
      if (!p) throw new NotFound()
      const { password } = await whose(p.name, given, [p]).catch((e) => { throw e instanceof WrongPassword ? new WrongPassword("Your current password is wrong.") : e })
      const hashed = await passwords.hash(next)
      let gone: Ended[] = []
      transaction(db, () => {
        // Another device may have changed it or ended this session meanwhile.
        if (passwordOf(p.id) !== password || !db.prepare("SELECT 1 FROM sessions WHERE id = ?").get(s.id)) throw new WrongPassword("Your current password is wrong.")
        setPassword(p.id, hashed)
        gone = drop("person = ? AND id <> ?", p.id, s.id)
      })
      tell(gone)
    },

    all: () => rows().map(({ id, name, role }) => ({ id, name, role })),

    invite(owner, name, role) {
      mustOwn(owner)
      name = label(name, badName)
      mustBeFree(name)
      if (this.invites(owner).some((i) => plain(i.name) === plain(name))) throw new Refused(saying("There is already an invite for {name}.", { name }))
      const id = randomUUID(), code = newSecret(), expires = now() + inviteMs
      db.prepare("INSERT INTO invites (id, fingerprint, name, role, expires) VALUES (?, ?, ?, ?, ?)").run(id, fingerprint(code), name, role, expires)
      return { id, code, expires }
    },
    invites(owner) {
      mustOwn(owner)
      db.prepare("DELETE FROM invites WHERE expires <= ?").run(now())
      return db.prepare("SELECT id, name, role, expires FROM invites ORDER BY rowid").all() as Invite[]
    },
    withdraw(owner, invite) {
      mustOwn(owner)
      if (!db.prepare("DELETE FROM invites WHERE id = ?").run(invite).changes) throw new NotFound()
    },

    reset(person) {
      // Typed by hand, maybe. There are 31^12 of them, far too many to guess one within its hour.
      const code = typedCode(12).replace(/.{4}(?=.)/g, "$&-")
      db.prepare("INSERT INTO resets (person, fingerprint, expires) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET fingerprint = excluded.fingerprint, expires = excluded.expires")
        .run(person, fingerprint(typed(code)), now() + resetMs)
      return code
    },
    look(code) {
      const invite = inviteOf(code), person = forgotOf(code), name = (which: (p: Person) => boolean) => rows().find(which)!.name
      if (invite) return { kind: "invite", name: invite.name, by: name((p) => p.role === "owner") } // only the owner invites
      if (!person) throw badLink()
      return { kind: "reset", name: name((p) => p.id === person) }
    },
    async join(code, password, device, phone) {
      const invited = () => inviteOf(code), forgot = () => forgotOf(code)
      if (!invited() && !forgot()) throw badLink()
      device = label(device, badDevice)
      suitable(password)
      passwords.room()
      const hashed = await passwords.hash(password)
      let made: SignedIn
      // Looked up again, since the same link may have been used meanwhile.
      const invite = invited(), person = forgot()
      if (invite) {
        mustBeFree(invite.name)
        server.addPerson(invite.name, invite.role, (id) => {
          if (!db.prepare("DELETE FROM invites WHERE id = ?").run(invite.id).changes) throw badLink()
          setPassword(id, hashed)
          made = start(id, device, phone)
        })
        return made!
      }
      if (!person) throw badLink()
      let gone: Ended[] = []
      transaction(db, () => {
        if (forgot() !== person) throw badLink() // replaced by another program
        setPassword(person, hashed)
        made = start(person, device, phone)
        gone = drop("person = ? AND id <> ?", person, made.session.id)
      })
      tell(gone)
      wrong.delete(fingerprint(plain(rows().find((p) => p.id === person)!.name)))
      return made!
    },
    onEnd: (f) => { listeners.push(f) },
    onSetUp: (f) => { whenSetUp.push(f) },
  }
}
