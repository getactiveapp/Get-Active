/**
 * Privacy Policy and Terms of Use shown in the app (Phase 15). docs/legal/*.md are generated from
 * this file (scripts/gen-legal-docs.mjs) so the app and the docs never drift apart.
 *
 * DRAFT: both documents must be reviewed by Jalen and a lawyer before launch. Legal entity, support email and website were confirmed by Jalen on Dec 20, 2026 (t82u).
 * Blanks in [brackets] (governing law, minimum age, refund policy, effective date) are deliberately left unfilled.
 */
export interface LegalSection {
  heading: string;
  paragraphs: string[];
}
export interface LegalDocument {
  title: string;
  status: string;
  updated: string;
  sections: LegalSection[];
}

export const LEGAL_DRAFT_NOTICE =
  'Draft — under review. This document has not yet been approved for launch and may change.';

export const PRIVACY_POLICY: LegalDocument = {
  title: 'Privacy Policy',
  status: LEGAL_DRAFT_NOTICE,
  updated: '[Effective date — to be set at launch]',
  sections: [
    {
      heading: 'Who we are',
      paragraphs: [
        'Get Active is a campus-life app operated by Get Active ("we", "us"). Questions about this policy or your data: support@getactiveapp.net. This policy is also published at https://getactiveapp.net/privacy.',
        'This policy explains what Get Active collects, why, who we share it with, how long we keep it and the choices you have.',
      ],
    },
    {
      heading: 'What we collect',
      paragraphs: [
        'Account details: your name, university email address, password (stored only as a secure hash by our authentication provider), university, account type (for example student, Active Member, Faculty, Staff or alumni), graduation year, job title, major, profile photo, bio, interests and username, as you provide them.',
        'Verification and roles: whether your university account is verified, approvals for Active Member or Active Alum status, organization roles and University Admin roles.',
        'Content you create: posts, photos, events, organization profiles, comments and likes, The Yard listings, offers and bids, Friend Finder settings, likes and matches (only if you turn Friend Finder on), reports you file, and messages you send to HYPE MAN.',
        'Event activity: events you register for, check-ins and attendance history, and manual check-in requests you submit.',
        'Location: only when you use I’m Here or turn on automatic check-in (see below). We do not store your precise location.',
        'Device and notifications: a push notification token for your device if you allow notifications, plus your notification settings.',
        'Usage: the dates you were active in the app (date only, no times or screens) to produce aggregate university analytics.',
        'Payments: if you buy an Active Alum or Active Member subscription, Stripe processes your payment. We receive the subscription status, plan and renewal dates, never your full card number.',
      ],
    },
    {
      heading: 'Location and check-in',
      paragraphs: [
        'When you tap I’m Here, the app reads one location fix and sends it to our server, which works out whether you are within the event’s check-in area. We keep only the result, your distance from the venue and the GPS accuracy, never your coordinates.',
        'Automatic check-in is optional and off by default. If you turn it on and allow “Always” location, your phone’s operating system watches only the venues of events you are going to and tells the app when you arrive, so the same server check can run. The app does not track your movements continuously.',
        'You can turn location off at any time in your phone’s settings; you can still use the rest of the app, and a manual check-in request is available when location isn’t possible.',
      ],
    },
    {
      heading: 'How we use your information',
      paragraphs: [
        'To run the app: create and secure your account, verify your university affiliation, show events, posts, organizations and The Yard to the right people at your university, record attendance and send the notifications you choose.',
        'Safety and moderation: to review reports, enforce our Terms, pause or restrict accounts and keep an audit log of administrative actions.',
        'Analytics: University Admins and Faculty with permission see aggregate, privacy-safe numbers (for example how many members were active or attended events). They do not see your location.',
        'HYPE MAN: to answer your questions about campus events and weather (see “AI features”).',
      ],
    },
    {
      heading: 'AI features (HYPE MAN)',
      paragraphs: [
        'HYPE MAN answers questions using Get Active data you are allowed to see and public weather data from Open-Meteo. Your question and the relevant event information are sent to OpenAI to generate the answer, and messages are checked with OpenAI’s moderation service. [Confirm OpenAI data-retention terms for the API account before launch.]',
        'AI answers can be wrong. Don’t rely on HYPE MAN for emergencies, medical, legal or financial advice. If you tell HYPE MAN you may be in danger, it points you to crisis resources.',
        'We keep your HYPE MAN conversations so you can see them again and so reported answers can be reviewed.',
      ],
    },
    {
      heading: 'Who sees your information',
      paragraphs: [
        'Other members of your university see your public profile, your posts and the content you share, according to the visibility rules in the app. Blocked members can’t see each other.',
        'University Admins at your university can see account and moderation information needed to run the university’s community.',
        'Service providers who process data for us: Supabase (database, authentication, file storage and server functions), OpenAI (HYPE MAN answers and moderation), Stripe (payments), Expo and Apple/Google push services (notifications), OpenStreetMap (map tiles and place search in The Yard) and Open-Meteo (weather). [Confirm the final provider list and hosting region before launch.]',
        'We don’t sell your personal information and we don’t use it for third-party advertising.',
        'We may disclose information if required by law or to protect the safety of members.',
      ],
    },
    {
      heading: 'How long we keep it',
      paragraphs: [
        'Account data and your content are kept while your account exists and deleted when you delete your account (see below).',
        'Active-day records (dates only) are kept for 400 days. Failed check-in attempts are kept for 30 days. Push delivery records are kept for 30 days. Payment event records from Stripe are kept for 90 days.',
        'Audit log entries of administrative actions are kept for accountability; they record the action, not your content. [Confirm retention periods with counsel.]',
      ],
    },
    {
      heading: 'Your choices and rights',
      paragraphs: [
        'Download my data: Profile → Privacy & safety → Download my data gives you a copy of your account data.',
        'Delete your account: Profile → Delete account permanently deletes your account and the content tied to it. If you have an active paid subscription, the app asks you to cancel it first so you aren’t charged again. You can also request deletion at https://getactiveapp.net/delete-account or by emailing support@getactiveapp.net.',
        'Notifications, location, camera and photos can be turned off at any time in the app or in your phone’s settings.',
        'Depending on where you live you may have additional rights (for example to access, correct or object). Contact support@getactiveapp.net.',
      ],
    },
    {
      heading: 'Security',
      paragraphs: [
        'Data is encrypted in transit. Access is controlled by row-level security in the database, so members can only read what they are allowed to see. No system is perfectly secure; report security concerns to support@getactiveapp.net.',
      ],
    },
    {
      heading: 'Children',
      paragraphs: [
        'Get Active is for university students, faculty, staff and alumni. It is not intended for children under [13/16 — confirm with counsel] and we don’t knowingly collect their information.',
      ],
    },
    {
      heading: 'Changes',
      paragraphs: [
        'We will update this policy when the app changes and tell you in the app about significant changes.',
      ],
    },
  ],
};

export const TERMS_OF_USE: LegalDocument = {
  title: 'Terms of Use',
  status: LEGAL_DRAFT_NOTICE,
  updated: '[Effective date — to be set at launch]',
  sections: [
    {
      heading: 'Agreement',
      paragraphs: [
        'These Terms are an agreement between you and Get Active. By creating an account or using Get Active you agree to them and to our Privacy Policy (https://getactiveapp.net/privacy). These Terms are also published at https://getactiveapp.net/terms.',
      ],
    },
    {
      heading: 'Eligibility and accounts',
      paragraphs: [
        'You must be a current student, faculty or staff member, or an alumnus/alumna of a participating university, and old enough to agree to these Terms. Keep your password secure; you are responsible for activity on your account. One person, one account.',
      ],
    },
    {
      heading: 'Community rules',
      paragraphs: [
        'Don’t post or list anything illegal, harassing, hateful, sexually explicit, violent or threatening; don’t impersonate others, spam, or share someone else’s private information.',
        'Don’t fake attendance or location, misuse check-in, or try to access data or features you aren’t allowed to.',
        'You can report content and members and block people. We and University Admins may remove content, pause or restrict accounts and keep records of these actions.',
      ],
    },
    {
      heading: 'Your content',
      paragraphs: [
        'You keep ownership of what you post. You give us a licence to host, display and distribute it within Get Active to operate the app. You are responsible for having the rights to what you upload.',
      ],
    },
    {
      heading: 'The Yard',
      paragraphs: [
        'The Yard lets members list items and services for in-person exchange on campus. Get Active doesn’t process payments for Yard listings, isn’t a party to any exchange and doesn’t guarantee items, buyers or sellers. Meet in safe, public places and follow the safety tips in the app. Prohibited items (for example weapons, drugs, stolen goods and anything illegal) are not allowed.',
      ],
    },
    {
      heading: 'Events and attendance',
      paragraphs: [
        'Event hosts are responsible for their events. Attendance records reflect the app’s check-in and may be corrected by University Admins.',
      ],
    },
    {
      heading: 'HYPE MAN (AI)',
      paragraphs: [
        'HYPE MAN gives AI-generated answers that may be incomplete or wrong. Don’t rely on it for emergencies or professional advice. Don’t use it to try to get around safety rules.',
      ],
    },
    {
      heading: 'Paid memberships',
      paragraphs: [
        'Active Alum and Active Member are paid subscriptions processed by Stripe. Prices are shown before you buy. Subscriptions renew until cancelled; you can cancel at any time and keep access until the end of the paid period. [Refund policy — to be decided.]',
      ],
    },
    {
      heading: 'Ending your account',
      paragraphs: [
        'You can delete your account at any time in the app. We may suspend or end accounts that break these Terms.',
      ],
    },
    {
      heading: 'Disclaimers and liability',
      paragraphs: [
        'Get Active is provided “as is”. To the extent the law allows, we aren’t liable for indirect or consequential losses, or for interactions between members on or off campus. [Liability wording to be reviewed by counsel.]',
      ],
    },
    {
      heading: 'Governing law and contact',
      paragraphs: [
        'These Terms are governed by the laws of [GOVERNING LAW / JURISDICTION]. Contact: support@getactiveapp.net or https://getactiveapp.net/support.',
      ],
    },
  ],
};
