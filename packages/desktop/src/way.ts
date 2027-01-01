// What the bots' browser in the app can't open: the home, and Fenir itself by
// any name it is reached by. Someone could sign in there, and their bot would
// then have all that they can do.
import { openHome, openReach } from "@fenir/home"

/** `doors`: how Fenir is opened, as it says itself. `at`: the address that this app uses. */
export const openWay = (o: { networks: () => string[]; doors: () => string[]; at: () => string | undefined }): ReturnType<typeof openReach> => openReach(openHome({ networks: o.networks }), {
  reach: () => ({ home: "closed", administer: false }), here: false,
  fenir: () => { const at = o.at(); return { port: 0, addresses: [], doors: [...o.doors(), ...(at ? [new URL(at).host] : [])] } },
})
