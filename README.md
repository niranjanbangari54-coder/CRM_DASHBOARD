# BusinessFlow 360 AI — Vercel deployment
AI Digital Growth Hub

This static project contains the existing interactive HTML dashboard. No npm install,
framework build, server or environment variables are needed for the demo.

## Option A: Direct upload
1. Visit https://vercel.com/drop and sign in to retain your deployment.
2. Upload the ZIP archive as supplied (or extract and drop the project folder).
3. Open the resulting URL. Claim the deployment if prompted.

## Option B: GitHub import
1. Extract the ZIP. Upload the contents to the root of a new GitHub repository.
2. Go to https://vercel.com/new and import that repository.
3. Framework Preset: Other. Root Directory: repository root.
   Build Command: empty (override if needed). Output Directory: . (project root).
   Install Command: empty. No environment variables.
4. Click Deploy and open the resulting URL.

## Option C: Vercel CLI
Extract the ZIP, open Terminal in the extracted project directory, and run:
```sh
npx vercel --prod
```
Sign in and follow the project setup prompts.

## Data and integration notice
This is a frontend demonstration. Records use browser local storage, which is
specific to the browser profile and domain. They do not synchronize across
devices or transfer automatically from the earlier local HTML file to Vercel.
Do not use sensitive customer or financial data until authentication, a secure
database, access control and backup policies are in place. Payment gateway screens
do not charge money; AI insights are local calculations and not a live AI API.
The project has not been deployed to a real Vercel account.

Official deployment documentation:
https://vercel.com/docs/deployments
https://vercel.com/docs/builds/configure-a-build
