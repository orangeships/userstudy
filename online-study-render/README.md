# Campus Design Study — Render deployment

This is the standalone deployment package. It intentionally excludes local `.env` files, API keys, prior session data, logs, build output, and test output.

## Local verification

```bash
npm ci
npm run check
npm run test:unit
npm run build
```

Docker uses the Playwright 1.59.1 Ubuntu image and its bundled Chromium:

```bash
docker build -t campus-design-study .
docker run --rm -p 10000:10000 \
  -e STUDY_LLM_API_KEY=YOUR_KEY \
  -v study-data:/var/data \
  campus-design-study
```

Open `http://localhost:10000/practice` or `http://localhost:10000/study`.

## Render deployment

1. Create a new private GitHub repository from this directory and push it.
2. In Render, choose **New > Blueprint** and select that repository.
3. Render reads `render.yaml` and asks for `STUDY_LLM_API_KEY`. Paste the Token Plan key there.
4. Create the Blueprint and wait for `/api/health` to become healthy.
5. Open the assigned `onrender.com` address and test both `/practice` and `/study`.

The Blueprint creates one paid Docker web service in Singapore and a 5 GB persistent disk mounted at `/var/data`. Automatic deploys are disabled so a code push cannot interrupt an active experiment. Trigger deployments manually outside study sessions.

## Stored data

- Formal sessions: `/var/data/study-sessions`
- Practice sessions: `/var/data/practice-sessions`

Only files under `/var/data` survive redeployment. Download or back up this directory regularly from Render.

## Secrets

Never commit `.env`. The API key must be stored only in Render's secret environment variable `STUDY_LLM_API_KEY`.
