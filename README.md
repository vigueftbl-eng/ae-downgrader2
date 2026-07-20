# AE Backsave — Render deployment package

This is a static website. It requires no database, API key, package installation, or build framework.

## Deploy on Render

Render deploys static sites from a GitHub, GitLab, or Bitbucket repository. It does not currently provide a direct ZIP-upload deployment flow.

1. Extract this ZIP.
2. Create a new repository on GitHub, GitLab, or Bitbucket.
3. Upload every extracted file and folder to the repository root. Keep `index.html`, `render.yaml`, and `assets` at the top level.
4. In Render, choose **New > Blueprint**.
5. Connect the repository containing these files.
6. Render detects `render.yaml`. Review the free static-site service and select **Deploy Blueprint**.

You can instead choose **New > Static Site**, connect the repository, set the build command to `echo "No build required"`, and set the publish directory to `.`.

## File structure

```text
index.html
render.yaml
assets/
  css/styles.css
  js/app.js
README.md
```

## Important compatibility limitation

After Effects AEP and FFX formats are proprietary. A browser cannot safely rewrite every newer feature into AE 2020 format. The website keeps the original untouched, inspects local metadata, verifies already-compatible files, and generates the supported previous-major back-save path for files that require After Effects.
