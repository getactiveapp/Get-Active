# App lock (off switch / maintenance screen) and minimum app version

Migration: `supabase/migrations/20261207008600_app_config_beta_switch.sql` (DEV only until Jalen approves PROD).

The switch was built to end the spring beta in mid-April 2027, because the sideloaded Android APK never expires. It stays in the app permanently after the July 2027 launch, left off, and can also be used as a maintenance screen. The minimum-version check can force updates after launch when a critical bug is fixed.

## Settings: `public.app_config` (one row)

| Column                                     | Meaning                                                                                                         |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `app_locked`                               | `true` shows the lock screen to everyone except app owners. Default `false`.                                    |
| `gate_title`                               | Lock screen title. `NULL` = "Beta's over, see you at the July launch". Up to 120 characters.                    |
| `gate_message`                             | Lock screen message. `NULL` = the beta thank-you message. Up to 1000 characters.                                |
| `update_title`                             | Update screen title. `NULL` = "Please update Get Active".                                                       |
| `update_message`                           | Update screen message. `NULL` = the default out-of-date message.                                                |
| `min_ios_version`, `min_ios_build`         | iPhone/iPad minimum app version (for example `1.0.0`) and build number (for example `16`). `NULL` = no minimum. |
| `min_android_version`, `min_android_build` | Android minimum version and versionCode. `NULL` = no minimum.                                                   |
| `ios_update_url`, `android_update_url`     | Where the "Update Get Active" button goes on each platform (`https://` only). If empty, the button is hidden.   |
| `updated_at`, `updated_by`                 | Set automatically when the row changes.                                                                         |

The column is named `app_locked` rather than `beta_ended`, because the switch outlives the beta, and rather than `maintenance_mode`, because it also covers the planned beta end and any other pause.

## Who can change it

Everyone, signed in or not, can read the row. Only app owners (active rows in `public.app_owners`) can update it; the database enforces this with row-level security. Owners can change it from the Supabase SQL editor, which runs as the database owner, or through the API while signed in as an owner.

## Owner SQL

Lock the app at the end of the beta (default beta text):

```sql
update public.app_config
   set app_locked = true,
       gate_title = null,
       gate_message = null
 where id;
```

Use it as a maintenance screen with custom text:

```sql
update public.app_config
   set app_locked = true,
       gate_title = 'Down for maintenance',
       gate_message = 'Get Active is getting a quick upgrade. Please check back in an hour.'
 where id;
```

Unlock the app (for example at the July launch):

```sql
update public.app_config set app_locked = false where id;
```

Force an update on older builds, per platform:

```sql
update public.app_config
   set min_ios_build = 16,
       min_android_build = 5,
       ios_update_url = 'https://testflight.apple.com/join/XXXXXXXX',
       android_update_url = 'https://play.google.com/store/apps/details?id=com.getactive.app'
 where id;
```

You can also set `min_ios_version` / `min_android_version`. A build is outdated when its version is lower than the minimum version, or, when the versions are equal, when its build number is lower than the minimum build. During the beta, point the Android URL at the current APK or Play testing link, and the iOS URL at the TestFlight link.

Remove a minimum again:

```sql
update public.app_config
   set min_ios_version = null, min_ios_build = null,
       min_android_version = null, min_android_build = null
 where id;
```

Check the current settings:

```sql
select app_locked, gate_title, gate_message, update_title, update_message,
       min_ios_version, min_ios_build, min_android_version, min_android_build,
       ios_update_url, android_update_url, updated_at
  from public.app_config;
```

## How the app behaves

- The app reads the settings at cold start and whenever it comes back to the foreground.
- Owners (checked on the backend by `get_app_config()`, which reads `app_owners`) bypass both screens.
- Offline, the app uses the last settings it loaded. If it never loaded any, it lets the person in. Once a device has seen `app_locked = true`, it stays locked while offline until it loads settings that say otherwise.
- If the installed version or build can't be read, the update screen is not shown.
- The lock screen wins over the update screen.
- Sign-in and password recovery are never covered. On both screens, signed-in people can still open Help & support, the Privacy Policy, Terms, and Refund Policy, download their data and delete their account (Privacy & safety), and sign out. Nobody is signed out automatically and no data is deleted.
- While `app_locked` is on, push notifications are paused for everyone except owners. Notifications still appear inside the app. Pushes queued before the lock are skipped instead of sent later.

## Builds

Only builds that include this feature check these settings. Native builds are required to ship it.
