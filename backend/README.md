# Portfolio API

The API stores portfolio content in PostgreSQL. It does not create, bundle, or
default to a local database; provide a connection string for a PostgreSQL
database you control.

## Configure

1. Copy `.env.example` to `.env` if you do not already have a local
   `backend/.env`.
2. Set `DATABASE_URL` to your PostgreSQL connection string and `JWT_SECRET` to
   a strong random secret.
3. Keep `.env` private and configure the same values as environment variables
   in your backend hosting provider.
4. From this directory, install dependencies and start the API:

   ```sh
   npm install
   npm start
   ```

On startup the API creates its required tables if they do not already exist.
This only creates missing tables; it does not erase existing data. Legacy
content is not imported automatically on startup; use the explicit migration
command below when you want to copy it.

To import the current public content from the legacy API into PostgreSQL, set
`LEGACY_API_URL` to its `/api/portfolio` base URL and run:

```powershell
$env:LEGACY_API_URL = "https://your-old-api.example.com/api/portfolio"
npm run migrate-legacy-api
```

The migration imports projects, certificates, internships, skills, and the
overview in one transaction. It keeps existing PostgreSQL records intact and
skips duplicate IDs, so rerunning it will not overwrite admin changes. Add
languages manually if the legacy API does not expose them.

For this project, the Neon CLI writes its environment values to the repository
root. The backend loads `backend/.env`, so its `DATABASE_URL` must be set there
when running the backend locally.

When deploying the API on Render, set the service root directory to `backend`,
use `npm install` as the build command and `npm start` as the start command.
Add `DATABASE_URL` and `JWT_SECRET` in the Render service's environment settings.
For admin uploads, also set `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`,
`AWS_ENDPOINT_URL_S3`, and `AWS_REGION` from the production Neon branch's
Object Storage environment. Uploads are stored in the public-read
`portfolio-media` bucket. Locally, after deploying the bucket, run this from
the repository root:

```sh
neon env pull --service object-storage --file backend/.env
```

In Render, add those four values to the backend service's environment settings.
For the Vercel frontend, set `VITE_API_URL` to the deployed API's
`/api/portfolio` URL and redeploy after changing it.

When deploying the API as a separate Vercel project, set the root directory to
`backend`. The `api/index.js` function forwards requests to the shared Express
app, and `vercel.json` rewrites `/api/*` requests to that function. Add
`DATABASE_URL` and `JWT_SECRET` as Production environment variables; add the
four `AWS_*` variables only if profile-image and CV uploads are needed.
Vercel's default 4.5 MB request-body limit is smaller than the backend's 20 MB
CV limit, so larger uploads require a direct-to-storage upload flow.

Create the first admin account by setting `ADMIN_USERNAME` and `ADMIN_PASSWORD`
and running:

```sh
npm run create-admin
```

Content can then be added and edited through the portfolio admin interface.
The frontend's `VITE_API_URL` should point to this backend's `/api/portfolio`
endpoint.

Messages submitted through the public contact form are saved in PostgreSQL and
shown in the admin dashboard's **Messages** inbox. Configure `SMTP_USER` and
`SMTP_PASS` with a Gmail account and its Google App Password to send email
notifications and replies. The Gmail account must have 2-Step Verification
enabled. Set `CONTACT_NOTIFICATION_EMAIL` and `CONTACT_NOTIFICATION_PHONE` to
where the owner should receive new-message alerts.

For phone alerts and replies, configure a Twilio account with
`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_SMS_FROM`. WhatsApp
delivery also needs `TWILIO_WHATSAPP_FROM` and an approved
`TWILIO_WHATSAPP_CONTENT_SID` template that contains the reply as variable
`{{1}}`; if WhatsApp is unavailable or not configured, the backend tries SMS.
Use E.164 phone numbers (for example, `+923001234567`) for owner notification
numbers. The contact form asks customers for permission before using their
phone number for a reply.

Set these values only in the backend hosting provider's environment settings.
For Vercel, add them to the separate backend project (`portfolio-u9bf`) under
**Settings → Environment Variables**. Never commit SMTP passwords, Twilio
tokens, or other credentials.
