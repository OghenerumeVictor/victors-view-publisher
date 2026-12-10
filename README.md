# Victor's View Publisher — Local MVP

A local social media publishing dashboard prototype for creating one post, previewing it across platforms, saving drafts, uploading media, and running a publish flow.

## What works now

- Local dashboard UI
- Image/video upload preview
- Global caption and hashtags
- Platform selection toggles
- Save draft locally
- Publish flow with per-platform dry-run results
- Local JSON storage in `data/posts.json`

## What does not publish for real yet

Real publishing requires OAuth credentials, app approval, and platform-specific implementation for each API. The service files are already separated so you can plug in Meta, TikTok, YouTube, and X connectors.

## Run locally

```bash
npm install
cp .env.example .env
npm start
```

Then open:

```bash
http://localhost:3000
```

## Project structure

```txt
public/              Frontend dashboard
src/store.js         Local JSON storage
src/services/        Per-platform publishing connectors
uploads/             Uploaded media files
server.js            Express API server
```

## Next recommended build step

Start with Facebook Page + Instagram because both use Meta developer setup. After that, add YouTube Shorts, TikTok, and X.
