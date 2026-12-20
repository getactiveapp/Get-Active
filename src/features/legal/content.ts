/**
 * Privacy Policy, Terms of Use and Refund, Cancellation & Billing Policy shown in the app (Phase 15). docs/legal/*.md are generated from
 * this file (scripts/gen-legal-docs.mjs) so the app and the docs never drift apart.
 *
 * DRAFT: the documents must be reviewed by Jalen and a lawyer before launch. Legal entity confirmed by Jalen on Dec 20, 2026 (t82u).
 * Website https://getactive-app.merlin.site and support email Getactive.engage@gmail.com confirmed by Jalen on Dec 20, 2026
 * (t100u, t102u); they replace the old domain that expired.
 * Governing law (Ohio state law), minimum age (17+) and the official Refund, Cancellation & Billing Policy were provided by Jalen on Dec 20, 2026 (t89u).
 * The effective date is deliberately left unfilled until launch.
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
        'Get Active is a campus-life app operated by Get Active ("we", "us"). Questions about this policy or your data: Getactive.engage@gmail.com. This policy is also published at https://getactive-app.merlin.site/privacy.',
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
        'Delete your account: Profile → Delete account permanently deletes your account and the content tied to it. If you have an active paid subscription, the app asks you to cancel it first so you aren’t charged again. You can also request deletion at https://getactive-app.merlin.site/delete-account or by emailing Getactive.engage@gmail.com.',
        'Notifications, location, camera and photos can be turned off at any time in the app or in your phone’s settings.',
        'Depending on where you live you may have additional rights (for example to access, correct or object). Contact Getactive.engage@gmail.com.',
      ],
    },
    {
      heading: 'Security',
      paragraphs: [
        'Data is encrypted in transit. Access is controlled by row-level security in the database, so members can only read what they are allowed to see. No system is perfectly secure; report security concerns to Getactive.engage@gmail.com.',
      ],
    },
    {
      heading: 'Children',
      paragraphs: [
        'Get Active is for university students, faculty, staff and alumni. You must be at least 17 years old to use Get Active. It is not intended for anyone under 17, and we don’t knowingly collect their information.',
      ],
    },
    {
      heading: 'Changes',
      paragraphs: [
        'We will update this policy when the app changes and tell you in the app about significant changes.',
      ],
    },
    {
      heading: 'Governing law and contact',
      paragraphs: [
        'This policy is governed by Ohio state law. Questions: Getactive.engage@gmail.com or https://getactive-app.merlin.site/support.',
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
        'These Terms are an agreement between you and Get Active. By creating an account or using Get Active you agree to them and to our Privacy Policy (https://getactive-app.merlin.site/privacy). These Terms are also published at https://getactive-app.merlin.site/terms.',
      ],
    },
    {
      heading: 'Eligibility and accounts',
      paragraphs: [
        'You must be a current student, faculty or staff member, or an alumnus/alumna of a participating university, and at least 17 years old. Keep your password secure; you are responsible for activity on your account. One person, one account.',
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
        'Active Alum and Active Member are paid subscriptions processed by Stripe. Prices are shown before you buy. Subscriptions renew until cancelled; you can cancel at any time and keep access until the end of the paid period. Refunds, cancellations and billing are governed by our Refund, Cancellation & Billing Policy (https://getactive-app.merlin.site/refund-policy), which is part of these Terms.',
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
        'These Terms are governed by Ohio state law. Contact: Getactive.engage@gmail.com or https://getactive-app.merlin.site/support.',
      ],
    },
  ],
};

export const REFUND_POLICY: LegalDocument = {
  title: 'Refund, Cancellation & Billing Policy',
  status: LEGAL_DRAFT_NOTICE,
  updated: '[Effective date — to be set at launch]',
  sections: [
    {
      heading: 'GET ACTIVE — OFFICIAL REFUND, CANCELLATION & BILLING POLICY',
      paragraphs: [
        'Effective Date: [Effective date — to be set at launch]',
        'Last Updated: [Effective date — to be set at launch]',
        'Company: Get Active',
        'Website: https://getactive-app.merlin.site',
      ],
    },
    {
      heading: '1. PURPOSE OF THIS POLICY',
      paragraphs: [
        'Get Active is a campus engagement platform designed to connect students, universities, campus organizations, and local businesses through events, opportunities, promotions, and personalized campus experiences.',
        'This Refund, Cancellation & Billing Policy establishes the conditions under which Get Active accepts payments, processes refunds, handles subscription cancellations, and resolves billing disputes.',
        'Our objective is to maintain a fair and transparent payment environment while protecting Get Active from fraudulent transactions, unauthorized refund claims, misuse of services, and financial losses.',
        'By purchasing, subscribing to, or otherwise paying for services through Get Active, you acknowledge that you have reviewed and agreed to this policy.',
      ],
    },
    {
      heading: '2. GENERAL REFUND POLICY',
      paragraphs: [
        'Unless otherwise required by applicable law or the payment provider’s rules, all payments made to Get Active are considered final once a purchase has been completed.',
        'Get Active does not guarantee refunds for purchases simply because a customer:',
        '• Changes their mind after purchasing.',
        '• Decides they no longer want or need the service.',
        '• Does not use their purchased subscription or account.',
        '• Fails to attend an event or participate in an opportunity.',
        '• Does not receive the expected level of engagement, exposure, or participation from other users.',
        '• Experiences a change in personal circumstances.',
        '• Fails to cancel a subscription before its renewal date.',
        'However, Get Active recognizes that certain circumstances may justify a refund. Refund requests will be reviewed individually based on the nature of the transaction, available evidence, service delivery, and applicable consumer protection requirements.',
        'Nothing in this policy eliminates rights that customers have under applicable law.',
      ],
    },
    {
      heading: '3. SUBSCRIPTION PAYMENTS AND AUTOMATIC RENEWALS',
      paragraphs: [
        'Get Active may offer paid subscription services to campus organizations, students, or other eligible users.',
        'Subscriptions may be billed monthly, annually, or according to another billing schedule displayed at checkout.',
        'By purchasing a subscription, the customer authorizes Get Active or its designated payment provider to charge the selected payment method according to the disclosed billing schedule.',
        'Automatic Renewal',
        '• Subscriptions automatically renew unless canceled before the next billing date.',
        '• Customers are responsible for managing their subscription and canceling before the renewal date if they do not wish to continue.',
        '• Renewal charges are generally nonrefundable once successfully processed, except where required by law or otherwise approved under this policy.',
        '• Get Active will disclose applicable subscription pricing, billing frequency, and renewal terms before purchase.',
        '• Customers will be responsible for keeping their payment information accurate and up to date.',
        'Subscription Cancellation',
        'Customers may cancel their subscriptions through the designated account or subscription management process.',
        'Canceling a subscription:',
        '• Stops future recurring charges after cancellation takes effect.',
        '• Does not automatically refund previously processed payments.',
        '• Generally allows access to paid features through the end of the already-paid billing period, unless otherwise disclosed or required by law.',
        '• Does not automatically delete the customer’s Get Active account.',
        'Customers must follow the cancellation process associated with their original payment method. Subscriptions purchased through Apple App Store or Google Play may need to be canceled through those platforms.',
      ],
    },
    {
      heading: '4. ELIGIBLE REFUND CIRCUMSTANCES',
      paragraphs: [
        'Although Get Active generally considers completed purchases final, refunds may be approved under the following circumstances.',
        'A. Duplicate Charges',
        'If a customer is charged more than once for the same purchase, subscription, or billing period, Get Active will investigate the transaction.',
        'If duplicate charges are verified, the additional payment will be refunded.',
        'B. Unauthorized Transactions',
        'Customers who believe that a transaction was completed without their authorization should contact Get Active as soon as possible.',
        'Get Active may request:',
        '• Transaction details.',
        '• The date and amount of the charge.',
        '• Relevant account information.',
        '• Additional information necessary to investigate the claim.',
        'Verified unauthorized transactions will be handled in accordance with applicable law and the requirements of the relevant payment provider.',
        'C. Technical Issues',
        'If a customer purchases a paid feature and cannot access that feature because of a verified technical issue directly attributable to Get Active, the company may provide:',
        '• Restoration of the purchased service.',
        '• An extension of the subscription period.',
        '• An account credit.',
        '• A partial refund.',
        '• A full refund when appropriate.',
        'Get Active will evaluate the severity, duration, and circumstances of the technical issue before determining an appropriate resolution.',
        'Temporary interruptions, routine maintenance, or isolated technical difficulties do not automatically qualify a customer for a refund.',
        'D. Failure to Deliver Purchased Services',
        'If Get Active accepts payment for a specific service but fails to deliver the purchased service, the customer may qualify for a partial or full refund depending on the circumstances.',
        'Get Active reserves the right to first attempt to resolve the issue by delivering the originally purchased service when reasonably possible.',
        'E. Incorrect Billing',
        'If Get Active or its payment provider incorrectly charges a customer due to a billing error, the transaction will be investigated and corrected.',
        'Verified billing errors will be refunded or adjusted accordingly.',
      ],
    },
    {
      heading: '5. NONREFUNDABLE PURCHASES',
      paragraphs: [
        'Except where required by applicable law, Get Active generally does not provide refunds for the following:',
        '• Unused subscription time.',
        '• Partially used subscription periods.',
        '• Failure to cancel before automatic renewal.',
        '• Purchases made by mistake when the service was successfully delivered.',
        '• Dissatisfaction with the popularity, engagement, or performance of an account.',
        '• Failure to receive expected followers, views, event attendance, registrations, or interactions.',
        '• Changes in an organization’s leadership or membership.',
        '• Removal of an organization from a campus.',
        '• Voluntary account deletion.',
        '• Account inactivity.',
        '• Loss of interest in the platform.',
        '• Suspension or termination resulting from a violation of Get Active’s Terms of Service, to the extent permitted by law.',
        'Get Active does not guarantee specific results from using its platform, including event attendance, advertising conversions, student engagement, or organizational growth.',
      ],
    },
    {
      heading: '6. CAMPUS ORGANIZATION PREMIUM ACCOUNTS',
      paragraphs: [
        'Get Active may offer premium accounts to registered campus organizations that want access to additional platform features.',
        'Premium organization accounts may include enhanced organizational tools, visibility, promotional features, or other benefits described at the time of purchase.',
        'The following terms apply:',
        '• Subscription payments are generally nonrefundable after successful processing.',
        '• Organizations are responsible for managing their subscriptions.',
        '• Organizations must cancel before their renewal date to avoid future charges.',
        '• Changes in organization leadership do not automatically qualify an account for a refund.',
        '• Organizations that stop operating or become inactive are not automatically entitled to refunds.',
        '• Get Active reserves the right to restrict or suspend premium features when an organization violates applicable platform policies or payment obligations.',
        'If a premium feature is permanently discontinued by Get Active during a prepaid billing period, Get Active may provide an appropriate credit, replacement service, or refund, subject to applicable law.',
      ],
    },
    {
      heading: '7. UNIVERSITY AND CAMPUS LICENSING AGREEMENTS',
      paragraphs: [
        'Universities, colleges, and other institutional partners may purchase Get Active through separate licensing agreements.',
        'Institutional purchases may include annual licensing fees, semester-based payments, or customized service agreements.',
        'All university licensing arrangements will be governed by the individual agreement signed between Get Active and the institution.',
        'Unless otherwise stated in the applicable agreement:',
        '• Licensing fees are generally nonrefundable after the licensing period begins.',
        '• Institutions are responsible for reviewing contract terms before payment.',
        '• Early termination does not automatically entitle an institution to a refund.',
        '• Renewal terms, payment schedules, and cancellation requirements will be established in the applicable agreement.',
        '• Any service interruptions or failure to meet contractual obligations will be handled according to the licensing agreement.',
        'In the event of a conflict between this policy and a signed institutional agreement, the signed agreement will control for that institutional transaction.',
      ],
    },
    {
      heading: '8. ADVERTISING AND PROMOTIONAL PURCHASES',
      paragraphs: [
        'Get Active may allow local businesses, organizations, and other approved advertisers to purchase promotional placements, advertisements, or sponsored content.',
        'Advertising purchases may include:',
        '• Sponsored posts.',
        '• Promotional placements.',
        '• Featured business listings.',
        '• Event promotions.',
        '• Other advertising opportunities offered by Get Active.',
        'Advertising Refund Conditions',
        'Unless otherwise required by law or specified in a separate advertising agreement:',
        '• Advertising purchases are generally nonrefundable once the campaign has started running.',
        '• Customers cannot request refunds solely because an advertisement did not generate their expected number of clicks, views, customers, or sales.',
        '• Customers are responsible for reviewing advertising details before submitting payment.',
        '• Advertisers may not receive refunds for campaigns that are properly delivered but produce lower-than-expected results.',
        'If Get Active fails to deliver a purchased advertising campaign due to an issue directly attributable to the company, Get Active may provide a replacement campaign, advertising credit, partial refund, or full refund depending on the circumstances.',
        'Get Active reserves the right to reject, pause, or remove advertisements that violate its advertising guidelines, platform policies, or applicable laws.',
      ],
    },
    {
      heading: '9. REFUND REQUEST PROCEDURE',
      paragraphs: [
        'Customers requesting refunds must submit a request through Get Active’s designated customer support channel.',
        'A refund request should include:',
        '• The customer’s name.',
        '• The email address associated with their Get Active account.',
        '• The transaction date.',
        '• The purchase amount.',
        '• The reason for requesting a refund.',
        '• Relevant supporting documentation, when applicable.',
        'Get Active may request additional information when reasonably necessary to investigate a claim.',
        'Review Process',
        '1. Get Active receives the refund request.',
        '2. The request is reviewed for eligibility.',
        '3. Get Active may contact the customer for additional information.',
        '4. The company evaluates the transaction and determines an appropriate resolution.',
        '5. The customer receives notification of the decision.',
        'Get Active aims to provide an initial response within five business days of receiving a complete refund request.',
        'More complicated investigations may require additional time. Customers will be informed if additional review is necessary.',
        'Submitting a refund request does not guarantee approval.',
      ],
    },
    {
      heading: '10. REFUND PROCESSING AND PAYMENT METHODS',
      paragraphs: [
        'Approved refunds will generally be returned to the original payment method whenever possible.',
        'Refund processing times depend on the payment provider, financial institution, and transaction method.',
        'Customers should generally allow 5–10 business days after Get Active initiates an eligible refund for the funds to appear, although processing may take longer depending on the provider.',
        'Get Active is not responsible for delays caused by banks, card issuers, Apple, Google, or other third-party payment processors.',
        'Third-Party Purchases',
        'Purchases made through Apple App Store, Google Play, or another third-party payment platform may be subject to that platform’s refund and cancellation procedures.',
        'Get Active cannot guarantee approval of refunds controlled by an external payment provider.',
        'Customers may need to submit refund requests directly through the original purchasing platform.',
      ],
    },
    {
      heading: '11. CHARGEBACKS AND PAYMENT DISPUTES',
      paragraphs: [
        'Customers are encouraged to contact Get Active before initiating a payment dispute when they believe a charge is incorrect or a purchase was not properly delivered.',
        'Get Active will investigate billing concerns and attempt to resolve legitimate disputes.',
        'The company may provide relevant transaction records, purchase confirmations, subscription information, cancellation records, and other documentation to payment processors when responding to disputed transactions.',
        'Get Active reserves the right, where permitted by law and payment provider rules, to:',
        '• Investigate suspected fraudulent transactions.',
        '• Restrict payment privileges associated with verified fraudulent activity.',
        '• Temporarily suspend access when necessary to prevent fraud or further unauthorized transactions.',
        '• Suspend or terminate accounts involved in payment fraud, abuse, or other violations of platform policies.',
        '• Pursue appropriate remedies for verified fraudulent activity.',
        'Customers will not be penalized merely for submitting a legitimate billing complaint or exercising their legal rights.',
      ],
    },
    {
      heading: '12. ACCOUNT SUSPENSION AND TERMINATION',
      paragraphs: [
        'Get Active reserves the right to suspend, restrict, or terminate accounts that violate its Terms of Service, engage in fraudulent activity, abuse platform features, or otherwise threaten the security and integrity of the platform.',
        'Where permitted by applicable law:',
        '• Refunds will not automatically be issued for unused subscription time following termination for a policy violation.',
        '• Previously completed transactions will not automatically become refundable because an account is suspended.',
        '• Outstanding payment obligations remain subject to the applicable agreement.',
        '• Get Active may deny access to paid features when payment obligations are not met.',
        'This section does not eliminate any refund rights or other remedies that customers may have under applicable law.',
      ],
    },
    {
      heading: '13. CHANGES TO PRICING AND BILLING TERMS',
      paragraphs: [
        'Get Active reserves the right to modify subscription prices, advertising rates, licensing fees, and other service charges.',
        'Any applicable price changes will be communicated in accordance with applicable law and payment platform requirements.',
        'Price changes will not retroactively modify payments already completed.',
        'Customers who do not agree with a future subscription price change may cancel their subscriptions before the new price takes effect.',
      ],
    },
    {
      heading: '14. POLICY MODIFICATIONS',
      paragraphs: [
        'Get Active reserves the right to update, revise, or modify this Refund, Cancellation & Billing Policy as its services, payment systems, and business operations evolve.',
        'Updated policies will be made available through the Get Active website or application.',
        'Where required by law, Get Active will provide notice of material changes before they take effect.',
        'Continued use of Get Active following the effective date of an updated policy constitutes acceptance only to the extent permitted by applicable law.',
      ],
    },
    {
      heading: '15. APPLICABLE LAW AND CUSTOMER RIGHTS',
      paragraphs: [
        'This policy will be interpreted in accordance with applicable laws and regulations governing the services provided by Get Active.',
        'Nothing in this policy is intended to waive, restrict, or eliminate consumer rights that cannot legally be waived.',
        'If any provision of this policy is determined to be unenforceable, the remaining provisions will remain effective to the extent permitted by law.',
      ],
    },
    {
      heading: '16. CONTACT AND CUSTOMER SUPPORT',
      paragraphs: [
        'Customers who have questions about billing, subscriptions, cancellations, or refund requests may contact Get Active through its designated customer support channels.',
        'Company: Get Active',
        'Website: https://getactive-app.merlin.site',
        'Support Email: Getactive.engage@gmail.com',
        'In-App Support: Available through the Get Active application, if enabled.',
        'Please include relevant transaction information when submitting billing inquiries to help expedite the review process.',
      ],
    },
    {
      heading: 'GET ACTIVE',
      paragraphs: ['Where students lives come alive.'],
    },
  ],
};
