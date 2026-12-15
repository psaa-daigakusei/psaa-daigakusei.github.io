# Portfolio website (Notion → GitHub Pages)

You edit content in Notion ("Portfolio Website" page). GitHub rebuilds the site daily, or on demand.

## One-time setup
1. **Notion integration**: notion.so/profile/integrations → New integration (Internal) → copy the secret.
2. **Give it access**: open the "Portfolio Website" page in Notion → ••• → Connections → add your integration.
3. **GitHub repo**: create a new public repo named `YOURUSERNAME.github.io` → "uploading an existing file" → drag in everything from this folder (including the `.github` folder) → Commit.
4. **Secret**: repo → Settings → Secrets and variables → Actions → New repository secret. Name `NOTION_TOKEN`, value = the Notion secret.
5. **Pages**: repo → Settings → Pages → Source: **GitHub Actions**.
6. **First build**: repo → Actions → "Build from Notion and deploy" → Run workflow. Site appears at `https://YOURUSERNAME.github.io`.

## Day to day
- Add a row to **Projects**, upload photos to **Images** (first = cover), tick **Published**. Tick **Featured** for the home slideshow.
- Write longer text and extra images in the project's page body.
- Updates go live automatically at 03:00 Bangkok time, or press **Run workflow** for now.

## Change the site name
Edit `site.config.mjs` on GitHub (pencil icon) → `siteName`.
