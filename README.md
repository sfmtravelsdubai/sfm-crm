# SFM Travels CRM

Leads, guests, bookings, documents, billing and reports for **sfmtravels.com** and **sfmtravels.co.in**.
MERN stack: MongoDB, Express, React (Vite), Node.js 22+.

## Run it on your computer
    npm install
    npm run setup     # creates server/.env with random secrets (first time only)
    npm run db        # starts MongoDB in Docker
    npm run dev       # open http://localhost:5180

Log in with `ADMIN_EMAIL` and `ADMIN_PASSWORD` from `server/.env`, then change the password under Settings.
To set the admin email and password at any time (also if you forget them): `npm run set-login`.
`npm test` runs the backend tests (MongoDB must be running; they use their own temporary databases).

## Roles
| Role | Can do |
| --- | --- |
| admin | Everything, including team, tax rates, voiding invoices and the audit log |
| sales | Their own leads, quotes, import, conversion, guests, bookings, documents |
| ops | Guests, bookings, itineraries, documents |
| accounts | Invoices, payments, finance reports (no document vault) |

## Employees and sharing out leads
An admin adds employees under Settings → Team with a username (or email), a role and a first password. Disabling someone signs them out at once.
New leads start with nobody assigned. Under Leads → Distribute leads, an admin splits the unassigned open leads evenly between sales employees, or types a number for each.
Leads that already have someone are never moved. An admin can also reassign a single lead from its own page. Both are recorded in the lead's activity.

Only admins see every lead. Everyone else sees only leads assigned to them, including on the dashboard and in exports; guests and bookings are shared.
A lead an employee adds or imports becomes theirs. If the customer already has an open lead with a colleague, the enquiry is added to that lead and stays with the colleague.

## Connect the websites
Each website's **server** sends new enquiries to the CRM. Never put the key in browser code.

    POST /api/intake/website
    X-Intake-Key: <INTAKE_KEY_COM or INTAKE_KEY_COIN from server/.env>
    Content-Type: application/json

    {"id":"ENQ-1A2B","name":"Asha","phone":"+919876543210","email":"","destination":"Dubai",
     "travelDate":"2027-01-10","adults":2,"children":0,"message":"4 nights"}

Only `name` and a phone or email are required. The key tells the CRM which website it is. Send your own `id` so a retry never creates a second lead.
Someone who already has an open lead gets the new enquiry added to that lead.

## Connect WhatsApp
Needs the WhatsApp Business Platform (Cloud API) for both numbers. In the Meta app set the webhook to `https://<your-crm>/api/intake/whatsapp`,
use `WHATSAPP_VERIFY_TOKEN`, subscribe to `messages`, then fill in `WHATSAPP_APP_SECRET` and the two phone number ids. Incoming messages become leads; the CRM does not send replies.

## Daily work
The dashboard lists customers **waiting for a reply** (longest wait first): anyone who wrote through a website or WhatsApp and has not been answered.
Logging a call, WhatsApp or email, adding a quote, or changing the stage clears it; so does "Mark as answered". A plain note does not.
Accounts also sees all money still to collect, however old, and invoices past their due date.

## Billing
INR bookings use GST, plus TCS for overseas packages (calculated on the GST-inclusive value). AED bookings use VAT. Rates are in Settings.
**Ask your accountant to confirm the rates and invoice format before sending real invoices.** For GST, choose IGST or CGST + SGST on each invoice.
A payment entered by mistake can be reversed by an admin; it stays on record.
Amounts are stored in paise/fils. INR and AED are never added together.

## Backups
`npm run backup` saves the local Docker database and the encrypted documents in `backups/`. Copy that folder to another device, and keep `VAULT_KEY` separately.
To restore the database (this replaces the current data):

    docker compose exec -T mongo mongorestore --port 27018 --archive --gzip --drop < backups/<date>/database.archive.gz

Documents: extract `documents.tar.gz` inside `server/`. With MongoDB Atlas, use its own backups instead.

## Going live
- Set `NODE_ENV=production` and serve over HTTPS (login cookies require it). Set `TRUST_PROXY=1` behind one reverse proxy.
- `npm run build`, then `npm start`: Express serves the API and the built site on one port.
- `MONGO_URL` must point to a replica set with a login (MongoDB Atlas works). The Docker database here has no password and is for local use only.
- Documents are encrypted in `server/storage` (`STORAGE_DIR`), so use a persistent disk. **Back up the database, that folder and `VAULT_KEY`**. Without the key the documents cannot be opened.
