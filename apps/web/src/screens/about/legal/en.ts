// Draft before legal review. State only what the app does; do not invent names, contacts, dates or promises.
import type { LegalDocuments } from './types.ts'

export const en: LegalDocuments = {
  terms: {
    status: 'draft',
    effectiveDate: null,
    sections: [
      { id: 'service', title: '1. What this app does', paragraphs: ['It is a tool that records baccarat results, entered by you or read from a screen you choose, and shows them arranged as roads.'] },
      { id: 'limits', title: '2. What it does not do', paragraphs: ['It has no betting, payment or game features.', 'It does not predict the next result or encourage betting. Past results have no effect on the next result.'] },
      { id: 'records', title: '3. Keeping your records', paragraphs: ['Records are kept in the browser storage of this device. If you sign in, they are also saved on the server so you can see them on several devices.', 'If you are not signed in, clearing site data or changing devices can remove your records. Export the records you need to keep.'] },
      { id: 'user', title: '4. What you need to check', paragraphs: ['You check that the results you enter or read from a screen match what actually happened.', 'You check the law where you live and the terms of any other service you use.'] },
      { id: 'pending', title: '5. Not yet decided', paragraphs: ['Operator details, contact, age requirement, liability, how these terms change and the effective date will be set after legal review.'] },
    ],
  },
  privacy: {
    status: 'draft',
    effectiveDate: null,
    sections: [
      { id: 'data', title: '1. What is stored', paragraphs: ['Shoe records: shoe name, results and pairs, time of each record, how it was entered', 'Settings: your choices such as language, result letters, vibration, left-handed layout and shortcuts, and when you confirmed the first notice', 'Only when you use screen reading: the screen type, the size of the shared screen, where the roads are on it, and when that was saved', 'Only when you sign in: your email address. Login codes, the values that keep you signed in, and the email and network address used to limit repeated requests are stored as hashes, not as the original text.'] },
      { id: 'storage', title: '2. Where it is stored', paragraphs: ['If you do not sign in, this information stays only in the browser storage of this device and is not sent to a server.', 'If you sign in, your email address and shoe records are also saved on the server. Settings and the position of the roads are not sent to the server.', 'Your email address is passed to an email delivery service to send the login code.'] },
      { id: 'screen', title: '3. Screen images', paragraphs: ['When you start screen reading and choose a screen, the app reads the roads on that screen. It does not receive sound.', 'Reading happens only on this device. Screen images are not saved or sent to a server. Only the results are saved, as shoe records.'] },
      { id: 'export', title: '4. Exporting files', paragraphs: ['A record file is saved to this device only when you press export. You manage the saved file.'] },
      { id: 'delete', title: '5. Deleting', paragraphs: ['"Delete device records" in Settings removes your shoe records and the saved position of the roads. Language and settings stay.', 'Clearing this site’s data in the browser removes the settings too.', 'Signing out keeps the records on the device and on the server. "Delete account" on the account page removes your account and the shoe records on the server.'] },
      { id: 'pending', title: '6. Not yet decided', paragraphs: ['How long data is kept on the server, the email delivery service, what the hosting server processes when you visit the web address, operator details, contact and the effective date will be set in the review before release.'] },
    ],
  },
}
