/** Commercial facts shown across the site, legal pages and checkout copy. Keep in one place. */
export const SITE = {
  name: 'XYZ Architecture Studio',
  domain: 'xyzicon.com',
  url: 'https://xyzicon.com',
  supportEmail: 'support@xyzicon.com',
  licenseFromEmail: 'licenses@xyzicon.com',
  proPriceUsd: 49,
  refundDays: 14,
  seller: {
    legalName: 'Datachain Consulting Pty Ltd',
    abn: '31 639 915 781',
    city: 'Sydney',
    state: 'New South Wales',
    country: 'Australia',
  },
  /** Date the current Terms / Privacy Policy took effect (ISO). */
  legalUpdated: '2026-12-04',
} as const;

export const SUPPORT_MAILTO = `mailto:${SITE.supportEmail}`;
