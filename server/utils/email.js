// utils/email.js
const nodemailer = require('nodemailer');
const { logger } = require('./logger');

// Create transporter
const transporter = nodemailer.createTransport({
  host: process.env.EMAIL_HOST,
  port: process.env.EMAIL_PORT,
  secure: false, // true for 465, false for other ports
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS
  }
});

// Verify connection configuration
transporter.verify((error) => {
  if (error) {
    logger.error('Email configuration error:', error);
  } else {
    logger.info('✅ Email server ready');
  }
});

// Send email function
const sendEmail = async (to, subject, html, text = '') => {
  try {
    const mailOptions = {
      from: `"HK Client Manager" <${process.env.EMAIL_USER}>`,
      to,
      subject,
      text: text || html.replace(/<[^>]*>/g, ''), // Strip HTML for text version
      html
    };

    const info = await transporter.sendMail(mailOptions);
    logger.info(`Email sent: ${info.messageId}`);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    logger.error('Error sending email:', error);
    return { success: false, error: error.message };
  }
};

// Send reminder email (in French)
const sendReminderEmail = async (to, reminderData) => {
  const { type, companyName, dueDate, daysLeft } = reminderData;
  
  let subject, html;
  
  switch(type) {
    case 'br_renewal':
      subject = '🔔 Rappel: Renouvellement BR';
      html = `
        <h2>Bonjour,</h2>
        <p>La Business Registration (BR) de votre société <strong>${companyName}</strong> expire dans <strong>${daysLeft} jours</strong> (le ${new Date(dueDate).toLocaleDateString('fr-FR')}).</p>
        <p>Merci de prévoir le renouvellement.</p>
        <p>Cordialement,<br>Votre équipe HK Client Manager</p>
      `;
      break;
      
    case 'annual_return':
      subject = '🔔 Rappel: Rapport Annuel';
      html = `
        <h2>Bonjour,</h2>
        <p>Le rapport annuel de votre société <strong>${companyName}</strong> est dû dans <strong>${daysLeft} jours</strong> (le ${new Date(dueDate).toLocaleDateString('fr-FR')}).</p>
        <p>Merci de préparer les documents nécessaires.</p>
        <p>Cordialement,<br>Votre équipe HK Client Manager</p>
      `;
      break;
      
    case 'service_renewal':
      subject = '🔔 Rappel: Renouvellement de Service';
      html = `
        <h2>Bonjour,</h2>
        <p>Le renouvellement annuel de vos services arrive à échéance dans <strong>${daysLeft} jours</strong>.</p>
        <p>Merci de prévoir le paiement.</p>
        <p>Cordialement,<br>Votre équipe HK Client Manager</p>
      `;
      break;
      
    default:
      subject = '🔔 Rappel HK Client Manager';
      html = `<p>${reminderData.message}</p>`;
  }
  
  return await sendEmail(to, subject, html);
};

module.exports = { sendEmail, sendReminderEmail };