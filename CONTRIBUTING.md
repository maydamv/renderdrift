# Contributing to Renderdrift

Thanks for wanting to help. Bug reports, ideas and pull requests are all welcome.

## Getting set up

```bash
git clone https://github.com/maydamv/renderdrift.git
cd renderdrift
cp .env.example .env
npm run dev:local        # Postgres + Redis in Docker, API/worker/UI on your machine
```

`npm run dev:local` needs Node 20+, Docker and tmux. Without tmux, follow the manual steps in the README.

To try a real regression, run the bundled demo site (`npm run demo:site`), create a project for `http://localhost:4600`, run it once, then `npm run demo:release v2` and run it again.

## Before you open a pull request

```bash
npm test                     # unit tests
npm run typecheck            # backend types
npm --prefix ui run build    # UI types + bundle
```

- Keep pull requests focused on one change.
- Add or update a test when you change behaviour in `src/`.
- If you add an environment variable, document it in `.env.example` and the README.

## Reporting bugs

Open an issue with what you ran, what you expected and what happened. For a visual bug in the review UI, a screenshot helps a lot.

## Security

Please don't open a public issue for a security problem. Use GitHub's private vulnerability reporting on this repository instead.
