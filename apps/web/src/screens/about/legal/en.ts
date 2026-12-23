// Draft before legal review. State only what the app does; do not invent names, contacts, dates or promises.
import type { LegalDocuments } from './types.ts'

export const en: LegalDocuments = {
  terms: {
    status: 'draft',
    effectiveDate: null,
    sections: [
      { id: 'service', title: '1. What this app does', paragraphs: ['It is a tool for entering baccarat results yourself and showing them arranged as roads.'] },
      { id: 'limits', title: '2. What it does not do', paragraphs: ['It has no betting, payment or game features.', 'It does not predict the next result or encourage betting. Past results have no effect on the next result.'] },
      { id: 'records', title: '3. Keeping your records', paragraphs: ['Records are kept in the browser storage of this device. There is no sign-in or syncing between devices yet.', 'Clearing site data or changing devices can remove your records. Export the records you need to keep.'] },
      { id: 'user', title: '4. What you need to check', paragraphs: ['You check that the results you enter match what actually happened.', 'You check the law where you live and the terms of any other service you use.'] },
      { id: 'pending', title: '5. Not yet decided', paragraphs: ['Operator details, contact, age requirement, liability, how these terms change and the effective date will be set after legal review.'] },
    ],
  },
  privacy: {
    status: 'draft',
    effectiveDate: null,
    sections: [
      { id: 'data', title: '1. What is stored', paragraphs: ['Shoe records: shoe name, results and pairs, time of each record, how it was entered', 'Settings: your choices such as language, result letters, vibration, left-handed layout and shortcuts, and when you confirmed the first notice'] },
      { id: 'storage', title: '2. Where it is stored', paragraphs: ['This information stays in the browser storage of this device and is not sent to a server.', 'There is no sign-in, account or syncing between devices yet.'] },
      { id: 'screen', title: '3. Screen images', paragraphs: ['This version has no screen recognition. Screen images are not sent to a server.'] },
      { id: 'export', title: '4. Exporting files', paragraphs: ['A record file is saved to this device only when you press export. You manage the saved file.'] },
      { id: 'delete', title: '5. Deleting', paragraphs: ['"Delete device records" in Settings removes your shoe records. Language and settings stay.', 'Clearing this site’s data in the browser removes the settings too.'] },
      { id: 'pending', title: '6. Not yet decided', paragraphs: ['What the hosting server processes when you visit the web address, operator details, contact and the effective date will be set in the review before release.'] },
    ],
  },
}
