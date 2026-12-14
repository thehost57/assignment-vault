# Connecting Google Classroom (one-time, ~5 minutes)

Assignment Vault reads Classroom with **read-only** permissions. It can see your classes, assignments and whether you turned them in. It can't change anything.

1. Go to https://console.cloud.google.com and sign in with the Google account you use for Classroom. (If your school account is blocked from the Cloud Console, use a personal account here. You still sign in with your school account on the site.)
2. Create a new project called **Assignment Vault**.
3. Go to **APIs & Services → Library**, search for **Google Classroom API**, and click **Enable**.
4. Go to **APIs & Services → OAuth consent screen** (also called "Google Auth Platform"):
   - User type: **External**
   - App name: Assignment Vault, plus your email
   - Under **Audience / Test users**, add the Google account you use for Classroom
5. Go to **Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**
   - Authorized JavaScript origins: `https://thehost57.github.io`
6. Copy the **Client ID** (it ends in `.apps.googleusercontent.com`).
7. Open Assignment Vault → **Settings** → paste it → **Save** → **Sync now**.

Google will warn you that the app is unverified. That's expected for your own app in testing mode: click **Continue**.

## If sync fails
- **"Access blocked" / admin message**: your school's Google Workspace admin doesn't allow outside apps to read Classroom. You can still add assignments manually.
- **"API not enabled"**: redo step 3 in the same project the Client ID came from.
- **"origin_mismatch"**: the URL in step 5 has to match the site address exactly (no trailing slash, no path).
