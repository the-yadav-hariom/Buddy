/**
 * BUDDY – Shortlisted Candidate Registration Form + Website Webhook Sync
 *
 * How to run in Google Apps Script (https://script.google.com):
 * 1. Create a new Apps Script project and paste this entire file.
 * 2. Update BUDDY_WEBHOOK_URL below if your BUDDY server runs on a public/tunneled URL.
 *    (Localhost cannot be reached directly from Google's cloud servers unless exposed via ngrok/Cloudflare Tunnel,
 *     or candidates can fill the built-in public form directly on your website at http://localhost:5174/register).
 * 3. Run `createBuddyRegistrationForm()` and authorize FormApp, SpreadsheetApp, DriveApp, and ScriptApp.
 * 4. Check View -> Execution log for your live Shareable Candidate Link & Admin Edit Link.
 */

const BUDDY_WEBHOOK_URL = 'http://localhost:5174/api/integrations/google-form-webhook';

function createBuddyRegistrationForm() {
  const FORM_TITLE = 'BUDDY – Shortlisted Candidate Registration Form';
  const FORM_DESCRIPTION =
    'Congratulations! You have been shortlisted for the next stage of recruitment at BUDDY. ' +
    'Please complete this registration form and submit the required information.';
  const CONFIRMATION_MESSAGE =
    'Thank you for completing your BUDDY shortlisted candidate registration. ' +
    'Your information has been successfully submitted. Our HR team will contact you regarding the next steps.';

  // 1. Create the Google Form
  const form = FormApp.create(FORM_TITLE);
  form.setTitle(FORM_TITLE);
  form.setDescription(FORM_DESCRIPTION);
  form.setConfirmationMessage(CONFIRMATION_MESSAGE);
  form.setCollectEmail(false);
  form.setProgressBar(true);
  form.setAllowResponseEdits(false);

  // 2. Question 1: Full Name (Short Answer, Required)
  form.addTextItem()
    .setTitle('Full Name')
    .setRequired(true);

  // 3. Question 2: Email Address (Short Answer, Required, Email Validation)
  const emailValidation = FormApp.createTextValidation()
    .requireTextIsEmail()
    .setHelpText('Please enter a valid email address.')
    .build();

  form.addTextItem()
    .setTitle('Email Address')
    .setValidation(emailValidation)
    .setRequired(true);

  // 4. Question 3: Mobile Number (Short Answer, Required)
  const phoneValidation = FormApp.createTextValidation()
    .requireTextMatchesPattern('^[+]?[0-9\\s\\-()]{7,20}$')
    .setHelpText('Please enter a valid mobile number (e.g., +971 50 123 4567 or +91 9876543210).')
    .build();

  form.addTextItem()
    .setTitle('Mobile Number')
    .setValidation(phoneValidation)
    .setRequired(true);

  // 5. Question 4: Applied Position / Post (Dropdown, Required)
  form.addListItem()
    .setTitle('Applied Position / Post')
    .setChoiceValues([
      'Full Stack Developer',
      'Frontend Developer',
      'Backend Developer',
      'React.js Developer',
      'Node.js Developer',
      'Java Developer',
      'Software Engineer',
      'Other'
    ])
    .setRequired(true);

  // 6. Question 5: Current Address (Paragraph)
  form.addParagraphTextItem()
    .setTitle('Current Address')
    .setRequired(false);

  // 7. Question 6: Date of Birth (Date)
  form.addDateItem()
    .setTitle('Date of Birth')
    .setRequired(false);

  // 8. Section Header for Document Uploads
  // Note: Google Apps Script FormApp does not support creating File Upload questions via code.
  // Add the File Upload fields (Resume, Candidate Photo, Supporting Document) in the Form Editor using the Admin Edit Link.
  form.addSectionHeaderItem()
    .setTitle('Document Uploads')
    .setHelpText(
      'Please upload your updated resume and supporting documents below. ' +
      'All uploaded files are stored securely in Google Drive.'
    );

  // 9. Create & Link Google Sheet for Responses
  const sheet = SpreadsheetApp.create('BUDDY – Shortlisted Candidate Responses');
  form.setDestination(FormApp.DestinationType.SPREADSHEET, sheet.getId());

  // 10. Organize Form & Sheet into a Dedicated Google Drive Folder
  const folder = DriveApp.createFolder('BUDDY – Shortlisted Candidate Registration');
  const formFile = DriveApp.getFileById(form.getId());
  const sheetFile = DriveApp.getFileById(sheet.getId());

  folder.addFile(formFile);
  folder.addFile(sheetFile);
  DriveApp.getRootFolder().removeFile(formFile);
  DriveApp.getRootFolder().removeFile(sheetFile);

  // 11. Install onFormSubmit trigger to push responses directly into the BUDDY website
  ScriptApp.newTrigger('onFormSubmit')
    .forForm(form)
    .onFormSubmit()
    .create();

  // 12. Output All Links in the Execution Log
  Logger.log('======================================================');
  Logger.log('BUDDY FORM CREATED SUCCESSFULLY');
  Logger.log('======================================================');
  Logger.log('Shareable Candidate Link: ' + form.getPublishedUrl());
  Logger.log('Admin Edit Link:          ' + form.getEditUrl());
  Logger.log('Linked Google Sheet:      ' + sheet.getUrl());
  Logger.log('Google Drive Folder:      ' + folder.getUrl());
  Logger.log('BUDDY Webhook Target:     ' + BUDDY_WEBHOOK_URL);
  Logger.log('======================================================');
}

function onFormSubmit(e) {
  const itemResponses = e.response.getItemResponses();
  const payload = {
    source: 'google-form-webhook',
    submitted_at: e.response.getTimestamp().toISOString(),
  };

  itemResponses.forEach(function (itemResp) {
    const title = itemResp.getItem().getTitle();
    const answer = itemResp.getResponse();

    if (title === 'Full Name') payload.full_name = String(answer || '');
    else if (title === 'Email Address') payload.email = String(answer || '');
    else if (title === 'Mobile Number') payload.phone = String(answer || '');
    else if (title === 'Applied Position / Post') payload.position_applied = String(answer || '');
    else if (title === 'Current Address') payload.current_address = String(answer || '');
    else if (title === 'Date of Birth') payload.date_of_birth = String(answer || '');
    else if (Array.isArray(answer) && answer.length > 0) {
      // Google Drive file IDs from File Upload items
      try {
        const file = DriveApp.getFileById(String(answer[0]));
        const blob = file.getBlob();
        const b64 = Utilities.base64Encode(blob.getBytes());
        const mime = blob.getContentType();
        if (mime.indexOf('image/') === 0 && !payload.photoBase64) {
          payload.photoBase64 = 'data:' + mime + ';base64,' + b64;
        } else if (!payload.resumeBase64) {
          payload.resumeBase64 = 'data:' + mime + ';base64,' + b64;
          payload.resumeFilename = file.getName();
          payload.resumeMimeType = mime;
        }
      } catch (err) {
        Logger.log('Could not read uploaded Drive file: ' + err);
      }
    }
  });

  UrlFetchApp.fetch(BUDDY_WEBHOOK_URL, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });
}
