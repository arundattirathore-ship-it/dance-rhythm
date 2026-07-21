Yes—this is possible. Every video uploaded through Performia can be sent to your own YouTube channel.
Important: your current API key is only for finding Shorts. Uploading videos needs OAuth 2.0, which is a secure “Allow Performia to upload to my YouTube channel” permission. An API key alone cannot upload videos. YouTube OAuth guide
How it will work
User uploads video on Performia
        ↓
Your backend receives it securely
        ↓
Backend uploads it using permission for YOUR YouTube channel
        ↓
YouTube returns video ID and link
        ↓
Performia saves and displays that YouTube video
Step 1 — Create the YouTube channel
Sign in to YouTube with the Google account you want to own all videos.
Create a channel, for example: Performia Official.
This channel will become the owner of every upload.
Do not ask your users for their YouTube passwords. They do not need YouTube accounts for this setup.
Step 2 — Set up Google Cloud
Go to Google Cloud Console.
Create a project, for example Performia Production.
Go to APIs & Services → Library.
Enable YouTube Data API v3.
Step 3 — Create OAuth credentials
Go to APIs & Services → OAuth consent screen.
Choose External if people outside your Google account can use the site.
Fill in:App name: Performia
Support email
Developer email

Add the scope:
https://www.googleapis.com/auth/youtube.upload
This scope allows the app to upload/manage videos for the YouTube account that authorizes it. YouTube scopes reference
Go to Credentials → Create Credentials → OAuth client ID.
Choose Web application.
Add this redirect URL for local development:
http://localhost:3000/auth/youtube/callback
Later, when you publish the site, add your real HTTPS address too:
https://your-domain.com/auth/youtube/callback
Copy the Client ID and Client Secret.
Step 4 — Add secrets to .env
Your .env will eventually include:
YOUTUBE_API_KEY=your_search_key
GOOGLE_CLIENT_ID=your_oauth_client_id
GOOGLE_CLIENT_SECRET=your_oauth_client_secret
GOOGLE_REDIRECT_URI=http://localhost:3000/auth/youtube/callback
Never put GOOGLE_CLIENT_SECRET in HTML, frontend JavaScript, or GitHub.
Step 5 — Connect only your channel once
You will add a private route such as:
http://localhost:3000/auth/youtube
You, as the website owner, open that route and sign in with the Google account that owns Performia Official.
Google asks for permission. Click Allow.
Your backend receives a special long-term token called a refresh token. Store that encrypted in your database/server storage. The backend uses it to upload future user videos to your channel—without needing you to sign in every time. OAuth access tokens expire; refresh tokens are used to obtain new ones. Official explanation
Step 6 — Build the real upload backend
Your current upload page only previews the video and shows an alert. To make it real, it needs these new backend parts:
POST /api/upload endpoint
Video file handling with size/type limits
Temporary storage or cloud storage (such as S3/Cloudinary)
A database record for the uploader, title, caption, status, and YouTube video ID
A YouTube upload function using your saved OAuth credentials
Progress/error handling
Automatic temporary-file deletion after a successful upload
For reliable large uploads, use YouTube’s resumable upload process. It allows uploads to recover after an interrupted connection. YouTube resumable-upload guide
Step 7 — Upload as private first
For safety, make every submitted video:
Private
or:
Unlisted
Then review it before making it public. You should also add community rules, copyright reporting, moderation, and a “I own/have rights to this video and audio” checkbox.
A key limitation: videos uploaded by an unverified API project are forced to private. To publish uploads publicly through the API, Google requires an API compliance audit. YouTube video API documentation
Important reality check
Because every video lands on your channel:
Your channel is responsible for copyright claims/strikes.
Users must agree that they own, or have permission to use, the video and music.
You need moderation before public publishing.
YouTube can limit uploads per channel/day. YouTube upload help
Also, YouTube does not support using a service account as a normal YouTube channel uploader; use OAuth connected to your real channel owner account. Official documentation
Your next development step would be to upgrade server.js and the current upload form to implement this upload pipeline.