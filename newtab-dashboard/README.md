# New Tab Dashboard

A Chrome extension that replaces the new tab page with follower counts, words written, emails sent, meetings, lines of code (day, week, month, year), a daily to-do list and monthly goals. Plain JavaScript, no build step. All data stays in Chrome's storage on your computer.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose this folder. Keep the folder where it is: Chrome runs the extension from it.
3. Open a new tab. If Chrome asks whether to keep the new page, keep it.

The to-do list, goals and hand-entered numbers work straight away. Click a follower count to edit it, or **+ Log** on a card to add to today (a negative number takes some off).

## Where the numbers come from

| Number | Source | Setup |
|---|---|---|
| Words written | Growth in Google Docs you edit | Google |
| Emails sent | Gmail's Sent label. The permission used cannot read message bodies | Google |
| Meetings | Primary calendar: timed events with someone else invited that you have not declined. Week, month and year include meetings still to come this month | Google |
| YouTube | Public subscriber count, which YouTube rounds above 1,000 | Google, plus your handle |
| Lines of code | Lines added in your commits on GitHub default branches | GitHub token |
| Substack | Public follower count, not subscribers. Undocumented source, so it may stop working | Your handle |
| X, Instagram | By hand, or read from your own profile page when you visit it | Optional switch in settings |
| Post performance | Posts, impressions, reactions and comments over 30 days, for channels in Buffer | Buffer key |
| LinkedIn | By hand. LinkedIn [bans extensions that read its pages](https://www.linkedin.com/help/linkedin/answer/a1341387) | None |

It syncs every 30 minutes while Chrome is open, and when you open a tab if the last sync is over 10 minutes old.

Good to know:

- Google Docs has no word history, so words count from the day you connect, and this year's total starts there too. Edits between two syncs are credited to the day of the last edit. Cutting text never subtracts. Pasted text counts.
- The first sync works back to January 1. Sent mail is read at about 250 messages a minute, and its card says so until it has finished.
- Code on a branch counts once it reaches the default branch. Merge commits and commits above 10,000 added lines are left out. To include commits an AI agent made under its own email, add that email in settings.
- X's terms also restrict automated reading. The switch is off by default, and only looks at your own profile while you have it open.

## Connect Google

Google requires each personal app to have its own client ID. Once is enough, for all your accounts.

1. Create a project at [console.cloud.google.com](https://console.cloud.google.com/projectcreate).
2. Enable four APIs in it: [Gmail](https://console.cloud.google.com/apis/library/gmail.googleapis.com), [Calendar](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com), [Drive](https://console.cloud.google.com/apis/library/drive.googleapis.com), [YouTube Data](https://console.cloud.google.com/apis/library/youtube.googleapis.com).
3. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview), fill in the app name and email, and choose **External**. Under **Audience**, click **Publish app**. In testing mode, Google signs you out every seven days.
4. Under **Clients**, create a client of type **Web application**. Add the redirect address shown in the dashboard's settings under **Authorized redirect URIs**.
5. Paste the client ID into settings and click **Connect a Google account**. Google warns that the app is unverified, because it is your own: choose **Advanced**, then continue, and tick every permission. Repeat for each account you send mail from.

A work account may need its administrator to allow the app.

## Connect GitHub

Create a [fine-grained token](https://github.com/settings/personal-access-tokens/new) with access to all repositories and read-only **Contents** permission, then paste it into settings. A fine-grained token covers one owner. To count several organisations, use a [classic token](https://github.com/settings/tokens/new) with the `repo` scope, which can also write, so guard it accordingly.

## Connect Buffer

Create an API key at [publish.buffer.com/settings/api](https://publish.buffer.com/settings/api), with permission to read insights if it asks, and paste it into settings. Buffer updates its numbers about once a day and limits requests, so the dashboard asks every six hours. Buffer has no follower counts.

## Tests

```bash
npm test
```

```bash
npm run test:e2e
```

The second loads the extension in Chromium with stand-in services and needs Playwright.
