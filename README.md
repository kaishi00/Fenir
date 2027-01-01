# Fenir

Fenir is a self-hosted assistant that one person installs and a whole
household uses. It chats, does real coding work on your own computers, and
keeps each person's life separate.

**Status: early.** The first two stages are built: a server that runs commands on
your own computers, contained, and picks up safely after a crash, and a web app
where each person of a household chats with models of their own or ones the owner
shares. Stage 1 was [tried on real computers](scripts/stage1/README.md), stage 2
[is being tried now](scripts/stage2/README.md). There is nothing to install yet.

## What it will be

- **Personal agent and coding first.** Every other feature gives way to these
  two.
- **Private by construction.** Each person owns their chats, memory,
  credentials, files and tasks. Sharing a project never shares anything
  personal.
- **Small context.** A new personal chat aims to start at about 3,000 tokens.
- **Work anywhere.** A task runs on whichever of your computers suits it, not
  only on the server.
- **Little upkeep.** One download installs it, it updates itself if you want, and
  a bad update undoes itself.
- **Add-ons.** Anything beyond the core plugs in.

The web app comes first and native apps follow, on the same public API.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
