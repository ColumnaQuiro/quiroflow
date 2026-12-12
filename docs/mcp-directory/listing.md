# QuiroFlow in Claude's connector directory

Everything the submission form at <https://claude.ai/directory/manage>
(**Submit new → MCP connector**) asks for, in the order it asks. Submitting
needs a paid Claude plan; on Team or Enterprise, an Owner submits.

Sources for the requirements: [submission](https://claude.com/docs/connectors/building/submission),
[review criteria](https://claude.com/docs/connectors/building/review-criteria),
[authentication](https://claude.com/docs/connectors/building/authentication),
[Software Directory Policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy).

## Before opening the form

- [ ] This PR is merged **and released**: the privacy policy section the
      listing links to (`/legal/privacy#ai-assistants`) and the
      troubleshooting/privacy sections of the docs page only exist once a
      release ships them.
- [ ] Every tool tested as a custom connector in Claude (see *Test & launch*).
- [ ] A reviewer account exists (see *Test account*). The Directory Policy
      (3.D) asks for one; reviewers write to ask for it if the connector is
      escalated to Verified review.

## 1. Connection

| Field | Value |
|---|---|
| Server URL | `https://app.quiroflow.com/api/mcp` |
| Users connect to different URLs | **No.** One URL for every clinic; the clinic is the one the person signs in to. |

## 2. Tools

Synced from the server. All five are read-only and carry `title`,
`readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`,
`openWorldHint: false` (`server/utils/clinicMcp.ts`), so none should be flagged:

| Tool | Title |
|---|---|
| `get_clinic_overview` | Clinic overview |
| `search_patients` | Search patients |
| `get_patient` | Patient |
| `list_appointments` | Appointments |
| `find_free_slots` | Free slots |

## 3. Listing

**Server name** (≤ 100): `QuiroFlow`

**One-liner** (≤ 200):

> Look up your clinic's patients, appointments and free times in QuiroFlow, the practice-management software for chiropractic and physiotherapy clinics. Read-only.

**Description** (≤ 2,000):

> QuiroFlow is practice-management software for chiropractic, physiotherapy and other manual-therapy clinics: calendar, patient records, billing and patient communication.
>
> This connector lets the clinic's team ask Claude about their clinic in plain words. Claude works as the person who connected it and sees exactly what their role sees in QuiroFlow, no more:
>
> - Who is booked today or tomorrow, for the whole clinic, one practitioner or one location, and which are first visits.
> - When there is a free time for a given appointment type, with the same rules as the clinic's own online booking.
> - A patient's contact details and their next and most recent appointments.
>
> It is read-only. Claude cannot book, move, cancel or edit anything, and clinical notes, documents, payments and messages are not available to it.
>
> Each person signs in with their own QuiroFlow login (including their two-factor code, if they use one) and approves the connection. Clinic owners decide which roles may connect an assistant, every patient record Claude opens is written to the clinic's activity log under the person who connected it, and anyone can disconnect at any time from Account settings in QuiroFlow, which takes effect immediately. QuiroFlow does not receive or store your conversations with Claude.
>
> Requires a QuiroFlow clinic account. Patient details are health data: connect it from a Claude plan your clinic is allowed to share them with.

**Categories** (1–5, pick from the form's list): Health / Healthcare,
Productivity, Scheduling / Calendar, Business operations, CRM — whichever of
these the form offers.

| Field | Value |
|---|---|
| Documentation URL | `https://developers.quiroflow.com/ai-assistants` |
| Privacy policy URL | `https://app.quiroflow.com/legal/privacy#ai-assistants` |
| Support contact | `hola@quiroflow.com` |
| Icon | [`quiroflow-icon-512.png`](quiroflow-icon-512.png) (512 × 512, from `public/logo/quiroflow-app-icon.svg`) |
| URL slug | `quiroflow` — **permanent once published** |

## 4. Use cases

**Primary use cases**

1. Front desk: see the day's or the week's appointments and who is new, without opening the calendar.
2. Scheduling: find a free time for a given appointment type and practitioner to offer a patient on the phone.
3. Patient lookup: a patient's phone or email and when they are next booked.

**Prerequisites:** a QuiroFlow clinic account (<https://quiroflow.com>).
Owners can connect straight away; for anyone else an owner turns on
*Connect AI assistants* for their role in Settings → Roles.

**Reads or writes:** reads only.

**Example prompts** (the Directory Policy, 3.E, asks for at least three):

1. "Who do I see tomorrow morning, and which of them are first visits?"
2. "Find me a free hour for an adjustment with any practitioner next week."
3. "What's the phone number of the patient called Laura Gómez, and when is her next appointment?"
4. "How many appointments does the clinic have this Friday, by practitioner?"

## 5. Company

| Field | Value |
|---|---|
| Company name | Columnaquiro S.L. |
| Website | `https://quiroflow.com` |
| Primary contact for review updates | hola@quiroflow.com |

## 6. Authentication

| Field | Value |
|---|---|
| Authentication requirement | **Always required** |
| Authentication method | **OAuth sign-in**, with the client registered dynamically (DCR). Leave Anthropic-held client ID / secret empty. |

What production already does (checked 12 Dec 2026):

- An unauthenticated `POST /api/mcp` returns **401** with
  `WWW-Authenticate: Bearer resource_metadata="https://app.quiroflow.com/.well-known/oauth-protected-resource/api/mcp"`.
- That document's `resource` is exactly `https://app.quiroflow.com/api/mcp`, and
  its first `authorization_servers` entry is Supabase Auth.
- The authorization-server metadata has a `registration_endpoint` (DCR),
  `code_challenge_methods_supported: ["S256", …]` and `token_endpoint_auth_methods_supported`
  including `none`. Claude registers itself with the redirect URI
  `https://claude.ai/api/mcp/auth_callback`; the consent screen is
  `pages/oauth/consent.vue`.
- No `client_id_metadata_document_supported`, so Claude uses DCR, not CIMD.
  Anthropic's docs prefer CIMD or Anthropic-held credentials *at high
  traffic*; DCR is fine for this volume.

## 7. Data handling

| Field | Value |
|---|---|
| API | **Our own** (first-party: QuiroFlow's database, served from app.quiroflow.com). |
| Handles personal health data | **Yes.** Patient names, contact details and appointments of clinics. |
| Sponsored content | No. |

Directory Policy points that apply and how they are met:

- **1.A / 1.B, healthcare is a high-risk use:** the connector makes no
  clinical decision and changes nothing; a person asks and reads every
  answer (human in the loop). The docs and the listing say patient details
  are health data and must go to a Claude plan the clinic may share them with.
- **1.D / 1.E, only the data needed:** each tool returns only what its
  question needs; clinical notes, documents, payments and messages are not
  exposed at all.
- **1.G, conversation data:** QuiroFlow never sees the conversation. Per
  request it logs who, which client, which tool, ok/error and duration —
  never arguments or results (`ai_assistant_requests`).
- **3.A, privacy policy:** `/legal/privacy#ai-assistants` covers what is
  collected, the assistant provider not being our subprocessor, retention,
  disconnecting, and contact.

## 8. Test & launch

Confirm every tool was run. The quickest way, from a Claude account:

1. Open <https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=QuiroFlow&connectorUrl=https%3A%2F%2Fapp.quiroflow.com%2Fapi%2Fmcp>, confirm, and **Connect**.
2. Sign in to QuiroFlow with the reviewer/demo login and **Allow**.
3. Ask the four example prompts above; between them they call all five tools.
4. Check the connection shows in QuiroFlow under Account settings → AI assistants, and the patient opened in step 3 in Settings → Activity log.

Never type credentials into the portal itself.

## 9. Compliance

Seven acknowledgments, all required: directory guidelines, first-party API
use, financial transactions (none), AI media generation (none), prompt
injection (tool descriptions contain no instructions to the model beyond
how to use the tool), conversation data collection (none), public
documentation (developers.quiroflow.com/ai-assistants).

## Test account

Reviewers need a login with **invented** data only, never a real clinic's
patients. Create a dedicated demo clinic in production (an owner login with
two-factor off, a few practitioners, appointment types and fictional
patients over the next two weeks), and give its credentials only when a
reviewer asks, by email — not in the form.

## After submitting

- The automatic scan lists it as a **Community** connector. Anthropic may
  escalate it to **Verified** review, slower, with a functional test of each
  tool. Questions: mcp-review@anthropic.com.
- Any change to the tools, the auth or the data practices must be told to
  Anthropic (Directory Policy 3.H) and may trigger a new review.
- Until it is listed, clinics can add it with the link in step 8.
