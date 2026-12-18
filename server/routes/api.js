
const { validate } = require('../middleware/validate');
const { eventSchema } = require('../validators');
const express = require('express');
const router = express.Router();
const prisma = require('../config/db');
const bcrypt = require('bcrypt');
const { getCache, setCache, invalidateCache } = require('../utils/cache');
const { isAdmin, verifyToken, optionalVerifyToken } = require('../middleware/auth');
const { sendNotificationEmail, emailWrap, getAdminEmails } = require('../utils/email');
const { upload } = require('../config/upload');
const { inr, computeEventRevenueAndSold } = require('../utils/helpers');
const path = require('path');
const fs = require('fs');

router.post('/api/upload', upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded' });
  }
  const url = `/uploads/${req.file.filename}`;
  res.json({ success: true, url });
});

// --- BOOKS & AUTHORS ---
const deleteCatalogueCache = () => {
  const cataloguePath = path.join(__dirname, '../uploads/catalogue.pdf');
  if (fs.existsSync(cataloguePath)) {
    try { fs.unlinkSync(cataloguePath); } catch (e) { console.error('Failed to delete catalogue PDF file:', e); }
  }
};

const getPaymentQrAttachment = () => {
  const localQrCandidates = [
    path.join(__dirname, '../utils/qr_code.jpeg'),
    path.join(__dirname, '../uploads/qr_code.jpeg'),
    path.join(__dirname, '../../public/qr_code.jpeg')
  ];
  const qrFilePath = localQrCandidates.find(p => fs.existsSync(p));
  const qrUrl = qrFilePath ? 'cid:paa_qr_code' : 'https://puneauthorsassociation.com/qr_code.jpeg';
  const emailOptions = qrFilePath
    ? { attachments: [{ filename: 'qr_code.jpeg', path: qrFilePath, cid: 'paa_qr_code' }] }
    : {};
  return { qrUrl, emailOptions };
};

const invalidateAuthorAndAdminCaches = (email, includePublicCatalogue = true) => {
  if (includePublicCatalogue) {
    deleteCatalogueCache();
    invalidateCache('books');
    invalidateCache('public-stats');
  }
  invalidateCache('adminAuthors');
  invalidateCache('admin:dashboard-stats');
  invalidateCache('author:group-analytics');
  if (email) {
    invalidateCache(`author:dashboard:${email}`);
    invalidateCache(`author:events:${email}`);
    invalidateCache(`authorData_${email}`);
  }
};

const notifyAdminsEmail = async (subject, heading, htmlBody) => {
  if (typeof sendNotificationEmail !== 'function' || typeof emailWrap !== 'function' || typeof getAdminEmails !== 'function') return;
  const adminEmails = getAdminEmails();
  if (!adminEmails) return;
  await sendNotificationEmail(adminEmails, subject, emailWrap(heading, htmlBody))
    .catch(e => console.error('Failed to send admin intimation email:', e));
};

const sendAuthorProfileApprovedPaymentEmail = async (author) => {
  if (!author?.email || typeof sendNotificationEmail !== 'function' || typeof emailWrap !== 'function') return;
  const upiId = 'info@puneauthorsassociation.com';
  const { qrUrl, emailOptions } = getPaymentQrAttachment();
  const titleCount = Math.max(1, Array.isArray(author.books) ? author.books.length : (author.titleCount || 1));
  const totalFee = 3000 * titleCount;
  const formattedFee = totalFee.toLocaleString('en-IN');
  const body = `
    <div style="font-size: 15px; color: #222; line-height: 1.6;">
      <p>Dear <strong>${author.name}</strong>,</p>
      <p>Congratulations! Your author profile and book details have been <span style="color: #16a34a; font-weight: bold;">APPROVED</span> by the Pune Authors' Association editorial team.</p>
      <div style="background: #fffbeb; border: 1.5px solid #fde68a; border-radius: 10px; padding: 18px; margin: 20px 0;">
        <div style="border-bottom: 1px dashed #d97706; padding-bottom: 10px; margin-bottom: 12px;">
          <span style="font-size: 13px; font-weight: bold; color: #92400e; text-transform: uppercase; letter-spacing: 0.5px;">One-Time Joining Fee: </span>
          <span style="font-size: 20px; font-weight: 800; color: #b45309;">₹${formattedFee}</span>
        </div>
        <p style="margin: 0 0 12px; font-size: 13px; color: #78350f;">Calculated at <strong>₹3,000 per title</strong> (${titleCount} submitted title${titleCount > 1 ? 's' : ''} × ₹3,000).</p>
        <div style="background: #ffffff; border: 1px solid #fef08a; border-radius: 8px; padding: 14px; text-align: center;">
          <p style="margin: 0 0 10px; font-size: 12px; font-weight: bold; color: #1e293b; text-transform: uppercase;">Scan QR to Pay via Any UPI App (GPay / PhonePe / Paytm):</p>
          <img src="${qrUrl}" alt="UPI QR Code" style="width: 150px; height: 150px; display: inline-block; border: 1px solid #e2e8f0; border-radius: 6px; padding: 4px; background: #fff;" />
          <p style="margin: 10px 0 0; font-size: 13px; font-weight: bold; color: #0f172a;">UPI ID: <span style="font-family: monospace; background: #f1f5f9; padding: 3px 8px; border-radius: 4px; border: 1px solid #e2e8f0;">${upiId}</span></p>
        </div>
      </div>
      <div style="background: #f0f9ff; border: 1px solid #bae6fd; border-radius: 8px; padding: 14px; margin: 18px 0;">
        <h4 style="margin: 0 0 6px; font-size: 14px; color: #0369a1;">Final Step to Activate Your Account:</h4>
        <ol style="margin: 0; padding-left: 20px; font-size: 13px; color: #0c4a6e; line-height: 1.6;">
          <li>Pay <strong>₹${formattedFee}</strong> using the QR code or UPI ID above.</li>
          <li>Take a screenshot of the payment receipt and note your <strong>Transaction ID / UTR</strong>.</li>
          <li>Log in to your Author Dashboard to upload your Transaction ID and payment screenshot.</li>
        </ol>
      </div>
      <div style="text-align: center; margin-top: 22px;">
        <a href="https://puneauthorsassociation.com/login" style="background-color: #1e3a5f; color: #ffffff; padding: 12px 26px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block; font-size: 14px;">Login & Complete Payment</a>
      </div>
    </div>
  `;
  await sendNotificationEmail(
    author.email,
    'Profile Approved: Complete Payment to Activate Your PAA Membership',
    emailWrap('Profile Approved — Payment Required', body),
    emailOptions
  );
  notifyAdminsEmail(
    `Author Profile Approved (Awaiting Payment): ${author.name}`,
    'Author Profile Approved — Awaiting Payment',
    `<p>Author profile for <strong>${author.name}</strong> (${author.email}) has been approved.</p>
     <p>They have been intimated via email to pay the one-time joining fee of <strong>₹${formattedFee}</strong> (${titleCount} title${titleCount > 1 ? 's' : ''} × ₹3,000).</p>`
  );
};

const parseEventDateHelper = (dStr) => {
  if (!dStr) return null;
  if (dStr instanceof Date) return isNaN(dStr.getTime()) ? null : dStr;
  try {
    const s = String(dStr).trim();
    if (!s) return null;
    let dt = new Date(s);
    if (!isNaN(dt.getTime())) return dt;
    dt = new Date(s.replace(/-/g, '/'));
    if (!isNaN(dt.getTime())) return dt;
    const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
    if (dmy) {
      dt = new Date(parseInt(dmy[3], 10), parseInt(dmy[2], 10) - 1, parseInt(dmy[1], 10));
      if (!isNaN(dt.getTime())) return dt;
    }
    return null;
  } catch (e) { return null; }
};

const isEventPastHelper = (evt) => {
  if (!evt) return false;
  if (evt.status === 'Past' || evt.status === 'Legacy Archive') return true;
  const startDate = parseEventDateHelper(evt.date || evt.startDate);
  if (!startDate) return false;
  let durationDays = 1;
  if (typeof evt.duration === 'string') {
    const match = evt.duration.match(/(\d+)\s*Days?/i);
    if (match && parseInt(match[1]) > 0) {
      durationDays = parseInt(match[1]);
    }
  }
  const endDate = new Date(startDate.getTime());
  endDate.setDate(endDate.getDate() + Math.max(1, durationDays) - 1);
  endDate.setHours(23, 59, 59, 999);
  return Date.now() > endDate.getTime();
};

const isEventEnded = (evt) => {
  if (!evt) return false;
  const startDate = parseEventDateHelper(evt.date || evt.startDate);
  if (!startDate) return false;
  let durationDays = 1;
  if (typeof evt.duration === 'string') {
    const match = evt.duration.match(/(\d+)\s*Days?/i);
    if (match && parseInt(match[1]) > 0) {
      durationDays = parseInt(match[1]);
    }
  }
  const endDate = new Date(startDate.getTime());
  endDate.setDate(endDate.getDate() + Math.max(1, durationDays) - 1);
  endDate.setHours(23, 59, 59, 999);
  return Date.now() > endDate.getTime();
};

const autoUpdatePastEvents = async () => {
  try {
    // 1. Transition ended Upcoming/Live events to Past
    const activeEvents = await prisma.event.findMany({
      where: { status: { in: ['Upcoming', 'Live'] } },
      select: { id: true, date: true, duration: true, name: true, category: true, eventType: true }
    });
    const toUpdateIds = [];
    for (const evt of activeEvents) {
      if (isEventEnded(evt)) toUpdateIds.push(evt.id);
    }
    if (toUpdateIds.length > 0) {
      await prisma.event.updateMany({
        where: { id: { in: toUpdateIds } },
        data: { status: 'Past' }
      });
      for (const id of toUpdateIds) {
        const evt = activeEvents.find(e => e.id === id);
        if (evt) {
          const isBookFair = (evt.name && evt.name.toLowerCase().includes('book fair')) || evt.category === 'Book Fair';
          if (isBookFair && evt.eventType === 'Stall') {
            await prisma.event.update({ where: { id }, data: { eventType: 'Book Fair' } });
            await prisma.galleryEvent.updateMany({ where: { eventId: id }, data: { type: 'Book Fair' } });
          }
        }
      }
    }
    // 2. Fix any existing past Book Fair events still labelled as Stall
    const pastStalls = await prisma.event.findMany({
      where: { status: { in: ['Past', 'Legacy Archive'] }, eventType: 'Stall' },
      select: { id: true, name: true, category: true }
    });
    for (const evt of pastStalls) {
      const isBookFair = (evt.name && evt.name.toLowerCase().includes('book fair')) || evt.category === 'Book Fair';
      if (isBookFair) {
        await prisma.event.update({ where: { id: evt.id }, data: { eventType: 'Book Fair' } });
        await prisma.galleryEvent.updateMany({ where: { eventId: evt.id }, data: { type: 'Book Fair' } });
      }
    }
  } catch (err) {
    console.error('autoUpdatePastEvents error:', err.message);
  }
};

const isEventLiveToday = (evt) => {
  if (!evt || evt.dateType === 'tentative' || (!evt.date && !evt.startDate)) return false;

  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const day = String(today.getDate()).padStart(2, '0');
  const todayStr = `${year}-${month}-${day}`;

  const evtDateStr = evt.date || evt.startDate;
  if (evtDateStr === todayStr) return true;

  const startDate = parseEventDateHelper(evtDateStr);
  if (!startDate) return false;

  startDate.setHours(0, 0, 0, 0);
  const now = new Date();
  now.setHours(0, 0, 0, 0);

  let durationDays = 1;
  if (typeof evt.duration === 'string') {
    const match = evt.duration.match(/(\d+)\s*Days?/i);
    if (match && parseInt(match[1]) > 0) {
      durationDays = parseInt(match[1]);
    }
  }

  const endDate = new Date(startDate.getTime());
  endDate.setDate(endDate.getDate() + Math.max(1, durationDays) - 1);
  endDate.setHours(23, 59, 59, 999);

  return now.getTime() >= startDate.getTime() && now.getTime() <= endDate.getTime();
};

// --- PUBLIC FORMS --- //

// Author Event Request (from Author Landing Page)
router.post('/api/author-event-request', async (req, res) => {
  try {
    const { name, email, phone, format, category, audience, proposedDate, proposedTime, location, description, organisationName, proposerName, designation, activities } = req.body;

    const eventActivitiesStr = activities || format || "N/A";
    const displayName = proposerName || name || "Valued Organizer";

    // Save to existing ContactInquiry table to avoid requiring AWS database migrations
    const formattedMessage = `[EVENT REQUEST]
Organisation: ${organisationName || "N/A"}
Proposer: ${proposerName || "N/A"}
Designation: ${designation || "N/A"}
Event Activities: ${eventActivitiesStr}
Format: ${eventActivitiesStr}
Category: ${category || "N/A"}
Audience: ${audience || "N/A"}
Date: ${proposedDate || "N/A"}
Time: ${proposedTime || "N/A"}
Location: ${location || "N/A"}
Phone: ${phone || "N/A"}

Description:
${description || ""}`;

    await prisma.contactInquiry.create({
      data: {
        name: proposerName || name || "Event Proposer",
        email,
        message: formattedMessage
      }
    });

    if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
      // 1. Email to Request Maker (Confirmation of receipt)
      if (email) {
        const userContent = `
          <p>Dear ${displayName},</p>
          <p>Thank you for submitting your literary event proposal to the <strong>Pune Authors' Association</strong>. We have received your request and our events committee is reviewing it.</p>
          
          <table style="width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 14px;">
            ${organisationName ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px; width: 35%;">Organisation</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${organisationName}</td></tr>` : ''}
            <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Proposer Name</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${displayName}</td></tr>
            ${designation ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Designation</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${designation}</td></tr>` : ''}
            <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Event Activity</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${eventActivitiesStr}</td></tr>
            ${category ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Category</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${category}</td></tr>` : ''}
            ${audience ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Target Audience</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${audience}</td></tr>` : ''}
            <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Proposed Date</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${proposedDate || "N/A"}</td></tr>
            ${proposedTime ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Proposed Time</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${proposedTime}</td></tr>` : ''}
            ${location ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Location / Venue</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${location}</td></tr>` : ''}
            <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Contact Phone</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${phone || "N/A"}</td></tr>
            ${description ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Description</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${description}</td></tr>` : ''}
          </table>

          <p><strong>What happens next?</strong></p>
          <p>Our team will review your proposal and get in touch with you shortly. You will also receive an email notification when your event request status is updated.</p>
          <p>Warm regards,<br><strong>Pune Authors' Association</strong></p>
        `;
        sendNotificationEmail(
          email,
          `Event Request Received: ${organisationName || displayName} - Pune Authors' Association`,
          emailWrap("Event Request Received", userContent)
        );
      }

      // 2. Email to Admin
      const { getAdminEmails } = require('../utils/email');
      if (typeof getAdminEmails === 'function') {
        const adminContent = `
          <p>A new Event Request has been submitted on the platform.</p>
          <table style="width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 14px;">
            ${organisationName ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px; width: 35%;">Organisation</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${organisationName}</td></tr>` : ''}
            <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Proposer Name</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${displayName}</td></tr>
            ${designation ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Designation</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${designation}</td></tr>` : ''}
            <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Email</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${email}</td></tr>
            <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Phone</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${phone || "N/A"}</td></tr>
            <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Event Activity</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${eventActivitiesStr}</td></tr>
            ${category ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Category</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${category}</td></tr>` : ''}
            ${audience ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Target Audience</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${audience}</td></tr>` : ''}
            <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Proposed Date</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${proposedDate || "N/A"}</td></tr>
            ${proposedTime ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Proposed Time</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${proposedTime}</td></tr>` : ''}
            ${location ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Location</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${location}</td></tr>` : ''}
            ${description ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Description</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${description}</td></tr>` : ''}
          </table>
          <p style="margin-top: 16px;">Please log in to the Operations / Admin Dashboard under <strong>Organize Event</strong> to review, accept, or reject this request.</p>
        `;
        sendNotificationEmail(getAdminEmails(), `New Event Request: ${organisationName || displayName}`, emailWrap("New Event Request", adminContent));
      }
    }

    res.json({ success: true, message: "Event request submitted" });
  } catch (error) {
    console.error("Error submitting event request:", error);
    res.status(500).json({ error: "Failed to submit request" });
  }
});

// --- PUBLIC CONTACT INQUIRY ---
router.post('/api/contact', async (req, res) => {
  try {
    const { name, email, message } = req.body;
    if (!name || !email || !message) return res.status(400).json({ error: 'Missing fields' });

    // Save to DB
    const inquiry = await prisma.contactInquiry.create({
      data: { name, email, message }
    });

    // Also create a Query so it appears in the Admin Helpdesk
    await prisma.query.create({
      data: {
        subject: `Contact Form: ${name}`,
        message: `From: ${email}

${message}`,
        status: 'Pending'
      }
    });

    if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
      const { getAdminEmails } = require('../utils/email');
      if (typeof getAdminEmails === 'function') {
        const adminContent = `
          <p>A new Contact Form inquiry has been received.</p>
          <p><strong>Name:</strong> ${name}</p>
          <p><strong>Email:</strong> ${email}</p>
          <p><strong>Message:</strong><br/>${message.replace(/\\n/g, '<br/>')}</p>
          <p>Please log in to the admin dashboard (Helpdesk) to reply.</p>
        `;
        sendNotificationEmail(getAdminEmails(), `New Contact Inquiry: ${name}`, emailWrap("New Contact Inquiry", adminContent));
      }
    }

    res.status(201).json(inquiry);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to submit' });
  }
});

// 1. Get all approved books for catalogue
router.get('/api/books', async (req, res) => {
  const { genre } = req.query;
  const cacheKey = `books:${genre || 'all'}`;
  const cached = getCache(cacheKey);
  if (cached) return res.json(cached);

  const where = {
    status: 'Approved',
    isArchived: false,
    author: {
      isArchived: false,
      status: { in: ['Active', 'Added New Book', 'Edited'] }
    }
  };
  if (genre) where.genre = genre;

  const books = await prisma.book.findMany({
    where,
    include: { author: true, reviews: { select: { rating: true } } }
  });

  const filteredBooks = books.filter(b => {
    if (!b.author || b.author.isArchived || !['Active', 'Added New Book', 'Edited'].includes(b.author.status)) return false;
    const extraData = b.author?.extraData;
    if (extraData && extraData.lateFines > 0 && extraData.fineDate) {
      const diffDays = (new Date().getTime() - new Date(extraData.fineDate).getTime()) / (1000 * 3600 * 24);
      if (diffDays > 3) return false;
    }
    return true;
  });

  setCache(cacheKey, filteredBooks, 60 * 1000); // 60s cache
  res.json(filteredBooks);
});

// 1a(i). Get public landing page stats
router.get('/api/public-stats', async (req, res) => {
  const cached = getCache('public-stats');
  if (cached) return res.json(cached);
  try {
    const authors = await prisma.author.count({ where: { status: 'Active' } });
    const books = await prisma.book.count({ where: { status: 'Approved' } });
    const genres = await prisma.book.findMany({ select: { genre: true }, distinct: ['genre'], where: { status: 'Approved' } });
    const categories = genres.filter(g => g.genre).length;

    const events = await prisma.event.count();
    const libraries = await prisma.library.count();

    // Total donated books
    const donationAgg = await prisma.donationBook.aggregate({
      _sum: { quantityDonated: true }
    });
    const totalDonatedBooks = donationAgg._sum.quantityDonated || 1400; // fallback if null

    // For fairs, if we don't have a specific tag, we can just use 3 or derive it.
    const fairs = 3;

    // Fetch system settings for manual overrides and landing page config
    const rawSettings = await prisma.systemSetting.findMany({
      where: {
        key: {
          in: [
            'manualAuthorsCount', 'manualBooksCount', 'manualEventsCount', 'manualDonatedBooksCount',
            'landing_hero_title', 'landing_hero_highlight', 'landing_hero_subtitle',
            'landing_title_color', 'landing_highlight_color', 'landing_subtitle_color',
            'landing_featured_categories',
            'author_hero_title', 'author_hero_highlight', 'author_hero_subtitle',
            'organizer_hero_title', 'organizer_hero_highlight', 'organizer_hero_subtitle',
            'about_page_image', 'invite_author_banner_image'
          ]
        }
      }
    });
    const settingsMap = {};
    rawSettings.forEach(s => settingsMap[s.key] = s.value);

    const stats = {
      authors: settingsMap['manualAuthorsCount'] ? parseInt(settingsMap['manualAuthorsCount']) : authors,
      books: settingsMap['manualBooksCount'] ? parseInt(settingsMap['manualBooksCount']) : books,
      categories: categories,
      events: settingsMap['manualEventsCount'] ? parseInt(settingsMap['manualEventsCount']) : events,
      fairs: fairs,
      airportLibraries: libraries,
      totalDonatedBooks: settingsMap['manualDonatedBooksCount'] ? parseInt(settingsMap['manualDonatedBooksCount']) : totalDonatedBooks,
      landingConfig: {
        heroTitle: settingsMap['landing_hero_title'] || "Helping indie authors publish, promote and sell.",
        heroHighlight: settingsMap['landing_hero_highlight'] || "authors",
        heroSubtitle: settingsMap['landing_hero_subtitle'] || "We provide independent authors with refined publishing assistance, strategic promotion, and curated distribution channels.",
        titleColor: settingsMap['landing_title_color'] || "#0f172a",
        highlightColor: settingsMap['landing_highlight_color'] || "#f16522",
        subtitleColor: settingsMap['landing_subtitle_color'] || "#334155",
        featuredCategories: settingsMap['landing_featured_categories'] ? JSON.parse(settingsMap['landing_featured_categories']) : [],
        authorHeroTitle: settingsMap['author_hero_title'] || '',
        authorHeroHighlight: settingsMap['author_hero_highlight'] || '',
        authorHeroSubtitle: settingsMap['author_hero_subtitle'] || '',
        organizerHeroTitle: settingsMap['organizer_hero_title'] || '',
        organizerHeroHighlight: settingsMap['organizer_hero_highlight'] || '',
        organizerHeroSubtitle: settingsMap['organizer_hero_subtitle'] || '',
        aboutPageImage: settingsMap['about_page_image'] || null,
        inviteAuthorBannerImage: settingsMap['invite_author_banner_image'] || null
      }
    };
    // Force nodemon restart to pick up generated Prisma Client
    setCache('public-stats', stats, 5 * 60 * 1000); // 5 mins
    res.json(stats);
  } catch (err) {
    console.error("public-stats error:", err);
    res.status(500).json({ error: 'Failed to fetch public stats' });
  }
});


// 1b. Get single book by ID (with author + reviews)
router.get('/api/books/:id', async (req, res) => {
  try {
    const book = await prisma.book.findUnique({
      where: { id: parseInt(req.params.id) },
      include: {
        author: true,
        reviews: { orderBy: { createdAt: 'desc' } }
      }
    });
    if (!book) return res.status(404).json({ error: 'Book not found' });

    const extraData = book.author?.extraData;
    if (extraData && extraData.lateFines > 0 && extraData.fineDate) {
      const diffDays = (new Date().getTime() - new Date(extraData.fineDate).getTime()) / (1000 * 3600 * 24);
      if (diffDays > 3) return res.status(403).json({ error: 'Book is temporarily suspended' });
    }

    res.json(book);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch book' });
  }
});

// Get reviews for a book
router.get('/api/books/:id/reviews', async (req, res) => {
  try {
    const reviews = await prisma.bookReview.findMany({
      where: { bookId: parseInt(req.params.id) },
      orderBy: { createdAt: 'desc' }
    });
    res.json(reviews);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch reviews' });
  }
});

// Submit a review for a book
router.post('/api/books/:id/reviews', async (req, res) => {
  try {
    const { reviewerName, rating, comment, writingStyleRating, contentQualityRating, enjoyedMost } = req.body;
    if (!reviewerName || !rating || !comment) {
      return res.status(400).json({ error: 'Name, rating and comment are required' });
    }
    if (rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'Rating must be between 1 and 5' });
    }

    // Idempotency: Check if a similar review was submitted very recently
    const recentDuplicate = await prisma.bookReview.findFirst({
      where: {
        bookId: parseInt(req.params.id),
        reviewerName,
        comment,
        createdAt: {
          gte: new Date(Date.now() - 5 * 60 * 1000) // within the last 5 minutes
        }
      }
    });

    if (recentDuplicate) {
      return res.status(200).json(recentDuplicate);
    }

    const review = await prisma.bookReview.create({
      data: {
        bookId: parseInt(req.params.id),
        reviewerName,
        rating: parseInt(rating),
        comment,
        writingStyleRating: writingStyleRating ? parseInt(writingStyleRating) : null,
        contentQualityRating: contentQualityRating ? parseInt(contentQualityRating) : null,
        enjoyedMost: enjoyedMost || null
      }
    });
    res.status(201).json(review);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to submit review' });
  }
});


// 2. Author Registration (creates author, user login, and their first book)
router.post('/api/authors/register', upload.any(), async (req, res) => {
  try {
    const {
      name, email, phone, whatsapp, password, bio, penName, city, state, instagram, facebook, linkedin, youtube,
      qualification, qualifications, institution, subject, dob, experience, skills, hobbies, whyJoining, aadharNumber, address, district, pincode, extraData, transactionId, conflictOfInterestSignature, agreedToGuidelines, agreedToInfoDoc, groupJoiningDate
    } = req.body;

    // Check if email already in use by an actual Author profile
    const existingAuthor = await prisma.author.findUnique({ where: { email } });
    if (existingAuthor) {
      return res.status(400).json({ error: 'Email already registered as an Author' });
    }
    const existingUser = await prisma.user.findUnique({ where: { email } });

    let booksArray = [];
    if (req.body.books) {
      try { booksArray = JSON.parse(req.body.books); } catch (e) { }
    }
    if (booksArray.length === 0 && req.body.title) {
      booksArray.push({
        title: req.body.title,
        subtitle: req.body.subtitle,
        genre: req.body.genre,
        subGenre: req.body.subGenre,
        synopsis: req.body.synopsis,
        pages: req.body.pages,
        mrp: req.body.mrp,
        stock: req.body.stock,
        language: req.body.language,
        isbn: req.body.isbn,
        publisher: req.body.publisher,
        publicationDate: req.body.publicationDate,
        edition: req.body.edition,
        format: req.body.format
      });
    }

    let qualificationsArray = [];
    if (qualifications) {
      try { qualificationsArray = JSON.parse(qualifications); } catch (e) { }
    } else if (qualification) {
      qualificationsArray.push({ qualification, institution, subject });
    }

    let photoUrl = req.body.photoUrl || null, paymentScreenshotUrl = req.body.paymentScreenshotUrl || null, qrCodeUrl = req.body.qrCodeUrl || null, certificateUrl = req.body.certificateUrl || null;
    let covers = {};
    let backCovers = {};
    if (req.body.covers) try { covers = JSON.parse(req.body.covers); } catch (e) { }
    if (req.body.backCovers) try { backCovers = JSON.parse(req.body.backCovers); } catch (e) { }
    if (Array.isArray(req.files)) {
      for (const file of req.files) {
        if (file.fieldname === 'photo') photoUrl = `/uploads/${file.filename}`;
        if (file.fieldname === 'paymentScreenshot') paymentScreenshotUrl = `/uploads/${file.filename}`;
        if (file.fieldname === 'qrCode') qrCodeUrl = `/uploads/${file.filename}`;
        if (file.fieldname === 'certificate') certificateUrl = `/uploads/${file.filename}`;
        if (file.fieldname === 'cover') covers[0] = `/uploads/${file.filename}`;
        if (file.fieldname === 'backCover') backCovers[0] = `/uploads/${file.filename}`;
        if (file.fieldname.startsWith('cover_')) {
          const idx = file.fieldname.split('_')[1];
          covers[idx] = `/uploads/${file.filename}`;
        }
        if (file.fieldname.startsWith('backCover_')) {
          const idx = file.fieldname.split('_')[1];
          backCovers[idx] = `/uploads/${file.filename}`;
        }
        if (file.fieldname.startsWith('certificate_')) {
          const id = file.fieldname.split('_')[1];
          const q = qualificationsArray.find(q => q.id == id);
          if (q) q.certificateUrl = `/uploads/${file.filename}`;
        }
      }
    }

    // Fallback logic for backward compatibility
    if (certificateUrl && qualificationsArray.length > 0 && !qualificationsArray[0].certificateUrl) {
      qualificationsArray[0].certificateUrl = certificateUrl;
    }

    const finalQualificationString = JSON.stringify(qualificationsArray);

    // Explicitly validate mandatory file uploads (cover, backCover, certificate)
    if (!covers[0]) {
      return res.status(400).json({ error: 'Book Front Cover is mandatory.' });
    }
    if (!backCovers[0]) {
      return res.status(400).json({ error: 'Book Back Cover is mandatory.' });
    }
    if (!qualificationsArray[0]?.certificateUrl) {
      return res.status(400).json({ error: 'Qualification Certificate is mandatory.' });
    }

    // Handle login user
    let user = existingUser;
    let finalHashedPassword;
    if (!existingUser) {
      if (!password) {
        return res.status(400).json({ error: 'Password is required for new registration' });
      }
      finalHashedPassword = await bcrypt.hash(password, 10);
      user = await prisma.user.create({
        data: { name, email, password: finalHashedPassword, role: 'AUTHOR', address }
      });
    } else {
      finalHashedPassword = existingUser.password;
      await prisma.user.update({
        where: { email },
        data: { name, address, role: existingUser.role === 'ADMIN' ? 'ADMIN' : 'AUTHOR' }
      });
    }

    let author;
    try {
      author = await prisma.author.create({
        data: {
          name: name || "NA",
          email: email || "NA",
          phone: phone || "NA",
          bio: bio || "NA",
          penName: penName || "NA",
          city: city || "NA",
          state: state || "NA",
          instagram: instagram || "",
          facebook: facebook || "",
          photoUrl: photoUrl || "",
          qrCodeUrl: qrCodeUrl || "",
          transactionId: transactionId || null,
          paymentScreenshot: paymentScreenshotUrl || null,
          qualification: finalQualificationString,
          institution: "NA",
          subject: "NA",
          certificateUrl: "",
          age: dob || "NA",
          experience: experience || "0",
          skills: skills || "NA",
          hobbies: hobbies || "NA",
          whyJoining: whyJoining || "NA",
          aadharNumber: aadharNumber || "NA",
          address: address || "NA",
          district: district || "NA",
          pincode: pincode || "000000",
          dob: dob || "NA",
          groupJoiningDate: groupJoiningDate ? new Date(groupJoiningDate) : undefined,
          skillsJson: (() => { try { return JSON.parse(skills) } catch (e) { return [] } })(),
          hobbiesJson: (() => { try { return JSON.parse(hobbies) } catch (e) { return [] } })(),
          qualificationsJson: qualificationsArray,
          extraData: (() => {
            let parsed = extraData ? JSON.parse(extraData) : {};
            delete parsed.draftQrUrl;
            delete parsed.draftPhotoUrl;
            delete parsed.draftPaymentUrl;
            delete parsed.draftCoverUrl;
            delete parsed.draftBackCoverUrl;
            parsed.linkedin = linkedin || "";
            parsed.youtube = youtube || "";
            parsed.conflictOfInterestSignature = conflictOfInterestSignature || "NA";
            if (agreedToGuidelines !== undefined) parsed.agreedToGuidelines = agreedToGuidelines === 'true' || agreedToGuidelines === true;
            if (agreedToInfoDoc !== undefined) parsed.agreedToInfoDoc = agreedToInfoDoc === 'true' || agreedToInfoDoc === true;
            return parsed;
          })(),
          books: {
            create: booksArray.map((b, idx) => ({
              title: b.title || "NA",
              subtitle: b.subtitle || "NA",
              genre: b.genre || "NA",
              subGenre: b.subGenre || "NA",
              synopsis: b.synopsis || "NA",
              pages: parseInt(b.pages) || 0,
              mrp: parseFloat(b.mrp) || 0,
              stock: parseInt(b.stock) || 0,
              language: b.language || "NA",
              isbn: b.isbn || "0000000000000",
              publisher: b.publisher || "NA",
              publicationDate: b.publicationDate || "NA",
              edition: b.edition || "1",
              format: b.format || "NA",
              printFormat: b.printFormat || "NA",
              purpose: b.purpose || "NA",
              coverUrl: covers[idx] || "",
              backCoverUrl: backCovers[idx] || "",
              status: 'Pending'
            }))
          }
        },
        include: { books: { where: { isArchived: false } } }
      });
    } catch (dbError) {
      // Rollback user if author fails AND user was just created
      if (!existingUser) {
        await prisma.user.delete({ where: { email } });
      }
      throw dbError;
    }

    invalidateCache('books');

    if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
      const regTitlesCount = Math.max(1, booksArray.length);
      const regTotalFee = (3000 * regTitlesCount).toLocaleString('en-IN');
      const emailContent = `
        <p>Dear ${author.name},</p>
        <p>Thank you for registering with the Pune Authors' Association.</p>
        <p>Your profile and book details have been received and are currently under editorial review (5–7 working days).</p>
        <p><strong>No payment is required right now.</strong> Once your profile is approved, you will receive an email with the payment QR code to complete the one-time joining fee of <strong>₹${regTotalFee}</strong> (₹3,000 per title × ${regTitlesCount} title${regTitlesCount > 1 ? 's' : ''}) and activate your membership.</p>
      `;
      sendNotificationEmail(author.email, "Application Received - PAA", emailWrap("Application Received", emailContent));

      const { getAdminEmails } = require('../utils/email');
      if (typeof getAdminEmails === 'function') {
        const adminContent = `
          <p>A new author has registered on the platform and is pending approval.</p>
          <p><strong>Name:</strong> ${author.name}</p>
          <p><strong>Email:</strong> ${author.email}</p>
          <p><strong>Phone:</strong> ${author.phone}</p>
          <p>Please log in to the admin dashboard to review their application.</p>
        `;
        sendNotificationEmail(getAdminEmails(), "New Author Registration Pending Approval", emailWrap("New Author Registration", adminContent));
      }
    }

    res.status(201).json(author);
  } catch (error) {
    console.error(error);
    require('fs').writeFileSync('last_error.log', error.stack || error.toString());
    res.status(500).json({ error: 'Registration failed', details: error.message });
  }
});

// Full re-application endpoint
// Author: Edit Profile (Full)
router.put('/api/author/edit-profile-full', verifyToken, upload.any(), async (req, res) => {
  try {
    const author = await prisma.author.findUnique({ where: { email: req.user.email }, include: { books: { where: { isArchived: false } } } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    let currentExtraData = author.extraData || {};
    if (typeof currentExtraData === 'string') {
      try { currentExtraData = JSON.parse(currentExtraData); } catch (e) { currentExtraData = {}; }
    }

    // We snapshot the entire author record so admin can diff it!
    if (!currentExtraData.hasPendingEdits) {
      const { extraData: _extraData, ...authorWithoutExtra } = author;
      currentExtraData.originalProfileData = authorWithoutExtra;
    }
    currentExtraData.hasPendingEdits = true;

    const {
      name, phone, whatsapp, bio, penName, city, state, instagram, facebook, linkedin, youtube,
      qualification, qualifications, institution, subject, dob, experience, skills, hobbies, whyJoining, aadharNumber, address, district, pincode, extraData, transactionId, conflictOfInterestSignature, agreedToGuidelines, agreedToInfoDoc, groupJoiningDate
    } = req.body;

    let booksArray = [];
    if (req.body.books) {
      try { booksArray = JSON.parse(req.body.books); } catch (e) { }
    }
    if (booksArray.length === 0 && req.body.title) {
      booksArray.push({
        title: req.body.title, subtitle: req.body.subtitle, genre: req.body.genre, subGenre: req.body.subGenre,
        synopsis: req.body.synopsis, pages: req.body.pages, mrp: req.body.mrp, stock: req.body.stock,
        language: req.body.language, isbn: req.body.isbn, publisher: req.body.publisher,
        publicationDate: req.body.publicationDate, edition: req.body.edition, format: req.body.format, purpose: req.body.purposeOfWriting, printFormat: req.body.printFormat
      });
    }

    let qualificationsArray = [];
    if (qualifications) {
      try { qualificationsArray = JSON.parse(qualifications); } catch (e) { }
    } else if (qualification) {
      qualificationsArray.push({ qualification, institution, subject });
    }

    let photoUrl = author.photoUrl, paymentScreenshotUrl = author.paymentScreenshot, qrCodeUrl = author.qrCodeUrl;
    let covers = {};
    let backCovers = {};

    let existingQuals = [];
    try { existingQuals = JSON.parse(author.qualification || '[]'); } catch (e) { }
    qualificationsArray.forEach(q => {
      const eq = existingQuals.find(ex => ex.id === q.id);
      if (eq && eq.certificateUrl) q.certificateUrl = eq.certificateUrl;
    });

    if (Array.isArray(req.files)) {
      for (const file of req.files) {
        if (file.fieldname === 'photo') photoUrl = `/uploads/${file.filename}`;
        if (file.fieldname === 'paymentScreenshot') paymentScreenshotUrl = `/uploads/${file.filename}`;
        if (file.fieldname === 'qrCode') qrCodeUrl = `/uploads/${file.filename}`;
        if (file.fieldname.startsWith('cover_')) {
          const idx = file.fieldname.split('_')[1];
          covers[idx] = `/uploads/${file.filename}`;
        }
        if (file.fieldname.startsWith('backCover_')) {
          const idx = file.fieldname.split('_')[1];
          backCovers[idx] = `/uploads/${file.filename}`;
        }
        if (file.fieldname.startsWith('certificate_')) {
          const id = file.fieldname.split('_')[1];
          const q = qualificationsArray.find(q => q.id == id);
          if (q) q.certificateUrl = `/uploads/${file.filename}`;
        }
      }
    }

    const finalQualificationString = JSON.stringify(qualificationsArray);

    if (extraData) {
      let incomingExtra = typeof extraData === 'string' ? JSON.parse(extraData) : extraData;
      if (typeof incomingExtra === 'string') {
        try { incomingExtra = JSON.parse(incomingExtra); } catch (e) { }
      }
      if (incomingExtra && typeof incomingExtra === 'object' && !Array.isArray(incomingExtra)) {
        currentExtraData = { ...currentExtraData, ...incomingExtra, hasPendingEdits: true, originalProfileData: currentExtraData.originalProfileData };
      }
    }

    if (linkedin) currentExtraData.linkedin = linkedin;
    if (youtube) currentExtraData.youtube = youtube;
    if (conflictOfInterestSignature) currentExtraData.conflictOfInterestSignature = conflictOfInterestSignature;
    if (agreedToGuidelines !== undefined) currentExtraData.agreedToGuidelines = agreedToGuidelines === 'true' || agreedToGuidelines === true;
    if (agreedToInfoDoc !== undefined) currentExtraData.agreedToInfoDoc = agreedToInfoDoc === 'true' || agreedToInfoDoc === true;

    await prisma.author.update({
      where: { id: author.id },
      data: {
        name, phone, bio, penName, city, state, instagram, facebook,
        photoUrl, qrCodeUrl,
        ...(transactionId ? { transactionId } : {}),
        ...(paymentScreenshotUrl ? { paymentScreenshot: paymentScreenshotUrl } : {}),
        qualification: finalQualificationString,
        age: dob, experience, skills, hobbies, whyJoining, aadharNumber, address, district, pincode, dob, skillsJson: (() => { try { return JSON.parse(skills) } catch (e) { return [] } })(), hobbiesJson: (() => { try { return JSON.parse(hobbies) } catch (e) { return [] } })(), qualificationsJson: qualificationsArray,
        ...(groupJoiningDate !== undefined && { groupJoiningDate: groupJoiningDate ? new Date(groupJoiningDate) : null }),
        status: 'Edited',
        extraData: currentExtraData
      }
    });

    const incomingBookIds = booksArray.map(b => parseInt(b.id)).filter(id => !isNaN(id));
    await prisma.book.updateMany({
      where: { authorId: author.id, id: { notIn: incomingBookIds } },
      data: { isArchived: true, status: 'Archived' }
    });

    for (let i = 0; i < booksArray.length; i++) {
      const b = booksArray[i];
      const bId = parseInt(b.id);
      const existingBook = !isNaN(bId) ? author.books.find(eb => eb.id === bId) : null;

      let isEdited = false;
      if (existingBook) {
        const normStr = (v) => (v === null || v === undefined || String(v).trim() === 'NA' ? '' : String(v).trim());
        const fields = ['title', 'subtitle', 'genre', 'subGenre', 'synopsis', 'purpose', 'language', 'isbn', 'publisher', 'publicationDate', 'edition', 'format', 'printFormat'];
        for (let f of fields) {
          if (normStr(b[f]) !== normStr(existingBook[f])) isEdited = true;
        }
        if ((parseInt(b.pages) || null) !== (existingBook.pages || null)) isEdited = true;
        if ((parseFloat(b.mrp) || 0) !== (existingBook.mrp || 0)) isEdited = true;
        if ((parseInt(b.stock) || 0) !== (existingBook.stock || 0)) isEdited = true;
        if (covers[i] || (i === 0 && covers[0])) isEdited = true;
        if (backCovers[i] || (i === 0 && backCovers[0])) isEdited = true;
      }

      const bookStatus = existingBook ? (isEdited ? 'Pending' : existingBook.status) : 'Pending';

      const bookData = {
        title: b.title, subtitle: b.subtitle, genre: b.genre, subGenre: b.subGenre,
        synopsis: b.synopsis,
        purpose: b.purpose, pages: parseInt(b.pages) || null, mrp: parseFloat(b.mrp) || 0,
        stock: parseInt(b.stock) || 0, language: b.language, isbn: b.isbn,
        publisher: b.publisher, publicationDate: b.publicationDate, edition: b.edition, format: b.format, printFormat: b.printFormat,
        status: bookStatus
      };
      if (covers[i] || (i === 0 && covers[0])) {
        bookData.coverUrl = covers[i] || covers[0];
      }
      if (backCovers[i] || (i === 0 && backCovers[0])) {
        bookData.backCoverUrl = backCovers[i] || backCovers[0];
      }
      if (existingBook) {
        await prisma.book.update({ where: { id: existingBook.id }, data: bookData });
      } else {
        await prisma.book.create({ data: { ...bookData, authorId: author.id } });
      }
    }

    notifyAdminsEmail(
      `Author Profile Edits Pending Review: ${author.name || name}`,
      "Profile Edits Submitted",
      `<p>Author <strong>${author.name || name}</strong> (${author.email}) has submitted full profile edits.</p>
       <p>The profile and books are now pending admin review.</p>
       <p>Please log in to the admin dashboard to review the changes.</p>`
    );

    invalidateAuthorAndAdminCaches(author.email, true);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    require('fs').writeFileSync('last_error.log', err.stack || err.toString());
    res.status(500).json({ error: 'Failed to update profile', details: err.message });
  }
});

// Delete Author Account (Soft Delete)
router.delete('/api/author/account', verifyToken, async (req, res) => {
  try {
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    await prisma.author.update({
      where: { id: author.id },
      data: { status: 'Deletion Requested' }
    });

    // Remove books immediately from the catalogue
    await prisma.book.updateMany({
      where: { authorId: author.id },
      data: { isArchived: true, status: 'Archived' }
    });

    if (typeof deleteCatalogueCache === 'function') deleteCatalogueCache();
    invalidateCache('books');
    invalidateCache('adminAuthors');
    invalidateCache('public-stats');

    // Notify admin team
    if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
      try {
        const { getAdminEmails } = require('../utils/email');
        if (typeof getAdminEmails === 'function') {
          sendNotificationEmail(
            getAdminEmails(),
            `Author Account Deletion Requested: ${author.name}`,
            emailWrap('Deletion Requested', `<p>Author <strong>${author.name}</strong> (${author.email}) has requested deletion of their account.</p>`)
          ).catch(e => console.error('Failed to send admin deletion email:', e));

          sendNotificationEmail(
            [author.email],
            `Account Deletion Requested - Pune Authors`,
            emailWrap('Deletion Requested', `<p>Hi ${author.name},</p><p>We have received your request to delete your account. It is currently pending administrative review. You will be notified once a decision has been made.</p>`)
          ).catch(e => console.error('Failed to send author deletion email:', e));
        }
      } catch (err) {
        console.error('Email notification failed for deletion:', err);
      }
    }

    res.json({ success: true });
  } catch (err) {
    console.error('Failed to delete account:', err);
    res.status(500).json({ error: 'Failed to delete account', details: err?.message || String(err) });
  }
});

// Request to Rejoin after Deletion
router.post('/api/author/rejoin', verifyToken, async (req, res) => {
  try {
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    await prisma.author.update({
      where: { id: author.id },
      data: { isArchived: false, status: 'Pending' }
    });

    // ✅ Also un-archive their books and set them to Pending so they appear for admin review
    await prisma.book.updateMany({
      where: { authorId: author.id, status: 'Archived' },
      data: { isArchived: false, status: 'Pending' }
    });

    // Notify admin team that this author wants to rejoin
    notifyAdminsEmail(
      `Author Rejoin Request: ${author.name}`,
      'Author Rejoin Request',
      `<p>Author <strong>${author.name}</strong> (${author.email}) has requested to rejoin the platform. Their profile status is now <strong>Pending</strong> and awaiting your review.</p><p>Please log in to the admin dashboard to approve or reject their request.</p>`
    );
    invalidateAuthorAndAdminCaches(author.email);

    res.json({ success: true });
  } catch (err) {
    console.error('Failed to send rejoin request:', err);
    res.status(500).json({ error: 'Failed to send rejoin request' });
  }
});

router.put('/api/author/reapply-full', verifyToken, upload.any(), async (req, res) => {
  try {
    const author = await prisma.author.findUnique({ where: { email: req.user.email }, include: { books: { where: { isArchived: false } } } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    const {
      name, phone, whatsapp, bio, penName, city, state, instagram, facebook, linkedin, youtube,
      qualification, qualifications, institution, subject, dob, experience, skills, hobbies, whyJoining, aadharNumber, address, district, pincode, extraData, transactionId, conflictOfInterestSignature, agreedToGuidelines, agreedToInfoDoc, groupJoiningDate
    } = req.body;

    let booksArray = [];
    if (req.body.books) {
      try { booksArray = JSON.parse(req.body.books); } catch (e) { }
    }
    if (booksArray.length === 0 && req.body.title) {
      booksArray.push({
        title: req.body.title, subtitle: req.body.subtitle, genre: req.body.genre, subGenre: req.body.subGenre,
        synopsis: req.body.synopsis, pages: req.body.pages, mrp: req.body.mrp, stock: req.body.stock,
        language: req.body.language, isbn: req.body.isbn, publisher: req.body.publisher,
        publicationDate: req.body.publicationDate, edition: req.body.edition, format: req.body.format, purpose: req.body.purposeOfWriting
      });
    }

    let qualificationsArray = [];
    if (qualifications) {
      try { qualificationsArray = JSON.parse(qualifications); } catch (e) { }
    } else if (qualification) {
      qualificationsArray.push({ qualification, institution, subject });
    }

    let photoUrl = author.photoUrl, paymentScreenshotUrl = author.paymentScreenshot, qrCodeUrl = author.qrCodeUrl;
    let covers = {};
    let backCovers = {};

    // Copy existing certificates
    let existingQuals = [];
    try { existingQuals = JSON.parse(author.qualification || '[]'); } catch (e) { }
    qualificationsArray.forEach(q => {
      const eq = existingQuals.find(ex => ex.id === q.id);
      if (eq && eq.certificateUrl) q.certificateUrl = eq.certificateUrl;
    });

    if (Array.isArray(req.files)) {
      for (const file of req.files) {
        if (file.fieldname === 'photo') photoUrl = `/uploads/${file.filename}`;
        if (file.fieldname === 'paymentScreenshot') paymentScreenshotUrl = `/uploads/${file.filename}`;
        if (file.fieldname === 'qrCode') qrCodeUrl = `/uploads/${file.filename}`;
        if (file.fieldname.startsWith('cover_')) {
          const idx = file.fieldname.split('_')[1];
          covers[idx] = `/uploads/${file.filename}`;
        }
        if (file.fieldname.startsWith('backCover_')) {
          const idx = file.fieldname.split('_')[1];
          backCovers[idx] = `/uploads/${file.filename}`;
        }
        if (file.fieldname.startsWith('certificate_')) {
          const id = file.fieldname.split('_')[1];
          const q = qualificationsArray.find(q => q.id == id);
          if (q) q.certificateUrl = `/uploads/${file.filename}`;
        }
      }
    }

    const finalQualificationString = JSON.stringify(qualificationsArray);

    await prisma.author.update({
      where: { id: author.id },
      data: {
        name, phone, bio, penName, city, state, instagram, facebook,
        photoUrl, qrCodeUrl,
        ...(transactionId ? { transactionId } : {}),
        ...(paymentScreenshotUrl ? { paymentScreenshot: paymentScreenshotUrl } : {}),
        qualification: finalQualificationString,
        age: dob, experience, skills, hobbies, whyJoining, aadharNumber, address, district, pincode, dob, skillsJson: (() => { try { return JSON.parse(skills) } catch (e) { return [] } })(), hobbiesJson: (() => { try { return JSON.parse(hobbies) } catch (e) { return [] } })(), qualificationsJson: qualificationsArray, status: 'Pending',
        ...(groupJoiningDate !== undefined && { groupJoiningDate: groupJoiningDate ? new Date(groupJoiningDate) : null }),
        extraData: (() => {
          let parsed = extraData ? JSON.parse(extraData) : (author.extraData || {});
          if (linkedin) parsed.linkedin = linkedin;
          if (youtube) parsed.youtube = youtube;
          if (conflictOfInterestSignature) parsed.conflictOfInterestSignature = conflictOfInterestSignature;
          if (agreedToGuidelines !== undefined) parsed.agreedToGuidelines = agreedToGuidelines === 'true' || agreedToGuidelines === true;
          if (agreedToInfoDoc !== undefined) parsed.agreedToInfoDoc = agreedToInfoDoc === 'true' || agreedToInfoDoc === true;
          parsed.isReapplied = true;
          return parsed;
        })()
      }
    });

    const incomingBookIds = booksArray.map(b => parseInt(b.id)).filter(id => !isNaN(id));
    await prisma.book.updateMany({
      where: { authorId: author.id, id: { notIn: incomingBookIds } },
      data: { isArchived: true, status: 'Archived' }
    });

    for (let i = 0; i < booksArray.length; i++) {
      const b = booksArray[i];
      const bId = parseInt(b.id);
      const existingBook = !isNaN(bId) ? author.books.find(eb => eb.id === bId) : null;

      let isEdited = false;
      if (existingBook) {
        const normStr = (v) => (v === null || v === undefined || String(v).trim() === 'NA' ? '' : String(v).trim());
        const fields = ['title', 'subtitle', 'genre', 'subGenre', 'synopsis', 'purpose', 'language', 'isbn', 'publisher', 'publicationDate', 'edition', 'format', 'printFormat'];
        for (let f of fields) {
          if (normStr(b[f]) !== normStr(existingBook[f])) isEdited = true;
        }
        if ((parseInt(b.pages) || null) !== (existingBook.pages || null)) isEdited = true;
        if ((parseFloat(b.mrp) || 0) !== (existingBook.mrp || 0)) isEdited = true;
        if ((parseInt(b.stock) || 0) !== (existingBook.stock || 0)) isEdited = true;
        if (covers[i] || (i === 0 && covers[0])) isEdited = true;
        if (backCovers[i] || (i === 0 && backCovers[0])) isEdited = true;
      }

      const bookStatus = existingBook ? (isEdited ? 'Pending' : existingBook.status) : 'Pending';

      const bookData = {
        title: b.title, subtitle: b.subtitle, genre: b.genre, subGenre: b.subGenre,
        synopsis: b.synopsis,
        purpose: b.purpose, pages: parseInt(b.pages) || null, mrp: parseFloat(b.mrp) || 0,
        stock: parseInt(b.stock) || 0, language: b.language, isbn: b.isbn,
        publisher: b.publisher, publicationDate: b.publicationDate, edition: b.edition, format: b.format, printFormat: b.printFormat,
        status: bookStatus
      };
      if (covers[i] || (i === 0 && covers[0])) {
        bookData.coverUrl = covers[i] || covers[0];
      }
      if (backCovers[i] || (i === 0 && backCovers[0])) {
        bookData.backCoverUrl = backCovers[i] || backCovers[0];
      }
      if (existingBook) {
        await prisma.book.update({ where: { id: existingBook.id }, data: bookData });
      } else {
        await prisma.book.create({ data: { ...bookData, authorId: author.id } });
      }
    }

    if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
      const emailContent = `
        <p>Dear ${author.name || name},</p>
        <p>We have received your updated application with the Pune Authors' Association.</p>
        <p>Your profile is now <strong>under review</strong> by our editorial team. We aim to process all applications within <strong>5–7 working days</strong>.</p>
        <p>We hope to be able to approve your application this time. If you have any questions in the meantime, feel free to reach out to us.</p>
        <p style="margin-top:16px;">Warm regards,<br/>Pune Authors' Association</p>
      `;
      sendNotificationEmail(author.email, "Reapplication Received – PAA", emailWrap("Reapplication Received", emailContent));

      notifyAdminsEmail(
        `Author Re-application Pending Review: ${author.name || name}`,
        "Author Re-application",
        `<p>Author <strong>${author.name || name}</strong> (${author.email}) has re-applied after a previous rejection.</p>
         <p>Their profile and books are now pending admin review.</p>
         <p>Please log in to the admin dashboard to review their re-application.</p>`
      );
    }

    invalidateCache(`author:dashboard:${req.user.email}`);
    invalidateCache(`authorData_${req.user.email}`);
    invalidateCache('adminAuthors');
    res.json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Reapplication failed', details: error.message });
  }
});

// 3. Get Author Dashboard details (mocking auth by just email query for now)
router.get('/api/authors/:email', async (req, res) => {
  const author = await prisma.author.findUnique({
    where: { email: req.params.email },
    include: { books: { where: { isArchived: false } } }
  });
  if (!author) return res.status(404).json({ error: 'Author not found' });
  res.json(author);
});

// 4. Operations Dashboard - Get all authors
router.get('/api/admin/authors', verifyToken, isAdmin, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    const skip = (page - 1) * limit;
    const includeArchived = req.query.includeArchived === 'true';
    // By default exclude archived (soft-deleted) authors; pass ?includeArchived=true to include them
    const authorWhere = includeArchived ? {} : { isArchived: false };

    const allSystemEvents = await prisma.event.findMany({
      where: { isArchived: false },
      select: { id: true, date: true, status: true, eventType: true, category: true }
    });

    const [authors, total] = await Promise.all([
      prisma.author.findMany({
        skip,
        take: limit,
        where: authorWhere,
        select: {
          id: true,
          name: true,
          penName: true,
          email: true,
          phone: true,
          whatsapp: true,
          bio: true,
          photoUrl: true,
          address: true,
          city: true,
          district: true,
          state: true,
          pincode: true,
          aadharNumber: true,
          qualification: true,
          qualificationsJson: true,
          institution: true,
          subject: true,
          age: true,
          dob: true,
          experience: true,
          skills: true,
          skillsJson: true,
          hobbies: true,
          hobbiesJson: true,
          whyJoining: true,
          certificateUrl: true,
          transactionId: true,
          paymentScreenshot: true,
          rejectionReason: true,
          facebook: true,
          instagram: true,
          status: true,
          createdAt: true,
          groupJoiningDate: true,
          extraData: true,
          qrCodeUrl: true,
          isArchived: true,
          books: {
            where: { isArchived: false },
            select: {
              id: true,
              title: true,
              genre: true,
              mrp: true,
              status: true
            }
          },
          _count: {
            select: {
              books: true,
              eventRegistrations: true,
              eventAuthors: true,
              donationRegistrations: true
            }
          },
          eventAuthors: {
            select: {
              eventId: true,
              optInStatus: true,
              event: { select: { name: true, date: true, eventType: true, category: true } }
            }
          },
          eventRegistrations: {
            select: {
              activityId: true,
              status: true
            }
          },
          donationRegistrations: {
            select: {
              announcement: {
                select: {
                  libraryId: true
                }
              }
            }
          }
        },
        orderBy: { createdAt: 'desc' }
      }),
      prisma.author.count({ where: authorWhere })
    ]);

    // Get global totals for dashboard stats (lightweight counts)
    const [totalActive, totalPending, totalSuspended] = await Promise.all([
      prisma.author.count({ where: { status: 'Approved' } }),
      prisma.author.count({ where: { status: 'Pending Verification' } }),
      prisma.author.count({ where: { status: 'Suspended' } })
    ]);

    const parseEvDate = (dStr) => {
      if (!dStr) return new Date(0);
      try {
        const s = typeof dStr === 'string' ? dStr : String(dStr);
        const dt = new Date(s.replace(/-/g, ' '));
        return isNaN(dt.getTime()) ? new Date(0) : dt;
      } catch (e) { return new Date(0); }
    };

    // Fetch all event request contactInquiries submitted by authors
    const allEventRequests = await prisma.contactInquiry.findMany({
      where: { message: { contains: '[EVENT REQUEST]' } },
      select: { email: true, name: true }
    });

    const eventReqCountMap = {};
    allEventRequests.forEach(er => {
      if (er.email) {
        const em = er.email.toLowerCase().trim();
        eventReqCountMap[em] = (eventReqCountMap[em] || 0) + 1;
      }
    });

    const mapped = authors.map(a => {
      const joinDate = a.groupJoiningDate ? new Date(a.groupJoiningDate) : new Date(a.createdAt);
      joinDate.setHours(0, 0, 0, 0);

      // Split eligible events: Fairs = category 'Book Fair', Events = everything else
      let eligibleEventsCount = 0;
      let eligibleFairsCount = 0;
      allSystemEvents.forEach(e => {
        const eTime = parseEvDate(e.date || e.startDate).getTime();
        if (eTime >= joinDate.getTime()) {
          if (e.category === 'Book Fair') eligibleFairsCount++;
          else eligibleEventsCount++;
        }
      });
      const eligibleCount = eligibleEventsCount + eligibleFairsCount;

      // Split participated into Events and Fairs
      let participatedEventsCount = 0;
      let participatedFairsCount = 0;
      const VALID_STATUSES = ['Registered', 'Approved', 'Pending Approval'];
      if (a.eventAuthors) {
        a.eventAuthors.forEach(ei => {
          if (VALID_STATUSES.includes(ei.optInStatus)) {
            if (ei.event && ei.event.category === 'Book Fair') participatedFairsCount++;
            else participatedEventsCount++;
          }
        });
      }
      if (a.eventRegistrations) {
        const inviteEventIds = new Set(a.eventAuthors ? a.eventAuthors.map(ei => ei.eventId) : []);
        a.eventRegistrations.forEach(er => {
          if (er.activityId && inviteEventIds.has(er.activityId)) return;
          if (VALID_STATUSES.includes(er.status)) participatedEventsCount++;
        });
      }
      const participatedCount = participatedEventsCount + participatedFairsCount;

      const edParsed = typeof a.extraData === 'string' ? (() => { try { return JSON.parse(a.extraData || '{}') } catch (e) { return {} } })() : (a.extraData || {});
      const aEmail = (a.email || '').toLowerCase().trim();
      const reqCount = eventReqCountMap[aEmail] || 0;
      let eventsOrganisedCount = 0;
      if (edParsed && typeof edParsed.eventsOrganisedCount === 'number') {
        eventsOrganisedCount = edParsed.eventsOrganisedCount;
      } else if (edParsed && typeof edParsed.organizedEventsCount === 'number') {
        eventsOrganisedCount = edParsed.organizedEventsCount;
      } else if (edParsed && typeof edParsed.organizedEvents === 'number') {
        eventsOrganisedCount = edParsed.organizedEvents;
      } else {
        eventsOrganisedCount = reqCount;
      }

      // Count distinct libraries donated to by this author
      const distinctLibraries = new Set();
      if (a.donationRegistrations) {
        a.donationRegistrations.forEach(dr => {
          if (dr.announcement && dr.announcement.libraryId) {
            distinctLibraries.add(dr.announcement.libraryId);
          }
        });
      }

      return {
        ...a,
        joined: a.groupJoiningDate ? a.groupJoiningDate.toISOString().split('T')[0] : a.createdAt.toISOString().split('T')[0],
        totalBooks: a.books.length, // books array is already filtered { isArchived: false }
        eventsPart: a._count.eventRegistrations + a._count.eventAuthors,
        eventParticipation: a.eventAuthors.map(ea => ({
          ...ea,
          status: ea.optInStatus === 'Awaiting Approval' ? 'Pending' : ea.optInStatus
        })),
        // Combined (original)
        aggEligibleEvents: eligibleCount,
        aggParticipatedEvents: participatedCount,
        // Events (Meet the Authors)
        aggEligibleEventsMeet: eligibleEventsCount,
        aggParticipatedEventsMeet: participatedEventsCount,
        // Fairs (Stall)
        aggEligibleFairs: eligibleFairsCount,
        aggParticipatedFairs: participatedFairsCount,
        // Library donations (count of distinct libraries donated to)
        libraryDonationsCount: distinctLibraries.size,
        // Events organised by the author
        eventsOrganisedCount: eventsOrganisedCount,
        extraData: edParsed
      };
    });

    res.json({
      data: mapped,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        totalActive,
        totalPending,
        totalSuspended
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed' });
  }
});

// Approve Author Deletion Request
router.post('/api/admin/authors/:id/approve-deletion', verifyToken, isAdmin, async (req, res) => {
  try {
    const authorId = parseInt(req.params.id);
    const author = await prisma.author.findUnique({ where: { id: authorId } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    // Mark author as archived but preserve all historical details, past events, sales, etc.
    await prisma.author.update({ where: { id: authorId }, data: { isArchived: true, status: 'Archived' } });
    
    // Only books are removed/archived from the public catalogue
    await prisma.book.updateMany({ where: { authorId }, data: { isArchived: true, status: 'Archived' } });
    
    // Only remove unconfirmed pending invites so they aren't kept on upcoming event rosters
    await prisma.eventAuthor.deleteMany({ where: { authorId, optInStatus: { in: ['Pending', 'Draft'] } } });

    if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
      sendNotificationEmail(
        [author.email],
        'Account Deletion Approved - Pune Authors',
        emailWrap('Account Deleted', `<p>Hi ${author.name},</p><p>Your request to delete your account has been approved and processed. Your books have been removed from the portal.</p>`)
      ).catch(e => console.error(e));
    }

    // Delete pre-generated catalogue.pdf if it exists so that it gets regenerated
    deleteCatalogueCache();
    invalidateCache('books');
    invalidateCache('adminAuthors');
    invalidateCache('public-stats');

    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to approve deletion' });
  }
});

// Reject Author Deletion Request
router.post('/api/admin/authors/:id/reject-deletion', verifyToken, isAdmin, async (req, res) => {
  try {
    const authorId = parseInt(req.params.id);
    const author = await prisma.author.findUnique({ where: { id: authorId } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    await prisma.author.update({ where: { id: authorId }, data: { status: 'Active' } });

    if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
      sendNotificationEmail(
        [author.email],
        'Account Deletion Rejected - Pune Authors',
        emailWrap('Deletion Request Rejected', `<p>Hi ${author.name},</p><p>Your request to delete your account was reviewed and has been rejected by the administration. Your account remains active.</p>`)
      ).catch(e => console.error(e));
    }

    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to reject deletion' });
  }
});

// Delete (Archive) Author
router.delete('/api/admin/authors/:id', verifyToken, isAdmin, async (req, res) => {
  try {
    const authorId = parseInt(req.params.id);
    const author = await prisma.author.findUnique({ where: { id: authorId } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    // Preserve author details, past event participation, sales, etc. Mark as Archived
    await prisma.author.update({
      where: { id: authorId },
      data: { isArchived: true, status: 'Archived' }
    });

    // Only their books are removed/archived from the public website
    await prisma.book.updateMany({
      where: { authorId },
      data: { isArchived: true, status: 'Archived' }
    });

    // Remove only unconfirmed pending event invites so author is never emailed or kept on new event rosters
    await prisma.eventAuthor.deleteMany({
      where: { authorId, optInStatus: { in: ['Pending', 'Draft'] } }
    });

    // Delete pre-generated catalogue.pdf if it exists so that it gets regenerated
    const cataloguePath = path.join(__dirname, '../uploads/catalogue.pdf');
    if (fs.existsSync(cataloguePath)) {
      try { fs.unlinkSync(cataloguePath); } catch (e) { console.error('Failed to delete catalogue PDF file:', e); }
    }

    // Invalidate caches
    invalidateCache('books');
    invalidateCache('adminAuthors');
    invalidateCache('public-stats');

    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to archive' });
  }
});

// Restore Author (Admin-initiated restore)
router.put('/api/admin/authors/:id/restore', verifyToken, isAdmin, async (req, res) => {
  try {
    const authorId = parseInt(req.params.id);
    const author = await prisma.author.findUnique({ where: { id: authorId } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    await prisma.author.update({ where: { id: authorId }, data: { isArchived: false, status: 'Active' } });

    // Restore only books that were archived (not those that were previously Rejected for other reasons)
    // Set them back to Approved so they appear in the catalogue immediately
    await prisma.book.updateMany({
      where: { authorId, isArchived: true, status: 'Archived' },
      data: { isArchived: false, status: 'Approved' }
    });

    // Delete pre-generated catalogue.pdf if it exists so that it gets regenerated
    const cataloguePath = path.join(__dirname, '../uploads/catalogue.pdf');
    if (fs.existsSync(cataloguePath)) {
      try { fs.unlinkSync(cataloguePath); } catch (e) { console.error('Failed to delete catalogue PDF file:', e); }
    }

    // Invalidate caches
    invalidateCache('books');
    invalidateCache('adminAuthors');
    invalidateCache('public-stats');
    deleteCatalogueCache();

    // Notify author they have been restored
    if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
      sendNotificationEmail(
        author.email,
        'Your PAA Author Profile Has Been Restored',
        emailWrap('Profile Restored', `<p>Dear ${author.name},</p><p>Your author profile and books have been <strong>restored</strong> by the Pune Authors\' Association administration. You can now log in to your dashboard and continue managing your inventory and orders.</p>`)
      ).catch(e => console.error('Failed to send restore email:', e));
    }

    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to restore' });
  }
});

// 5. Operations Dashboard - Approve Author
router.put('/api/admin/authors/:id/full-update-and-approve', verifyToken, isAdmin, upload.any(), async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const author = await prisma.author.findUnique({ where: { id }, include: { books: { where: { isArchived: false } } } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    const {
      name, email, phone, whatsapp, bio, penName, city, state, instagram, facebook, linkedin, youtube,
      qualification, qualifications, institution, subject, dob, experience, skills, hobbies, whyJoining, aadharNumber, address, district, pincode, extraData, transactionId, conflictOfInterestSignature, agreedToGuidelines, agreedToInfoDoc, groupJoiningDate
    } = req.body;

    let booksArray = [];
    if (req.body.books) {
      try { booksArray = JSON.parse(req.body.books); } catch (e) { }
    }
    if (booksArray.length === 0 && req.body.title) {
      booksArray.push({
        title: req.body.title, subtitle: req.body.subtitle, genre: req.body.genre, subGenre: req.body.subGenre,
        synopsis: req.body.synopsis, pages: req.body.pages, mrp: req.body.mrp, stock: req.body.stock,
        language: req.body.language, isbn: req.body.isbn, publisher: req.body.publisher,
        publicationDate: req.body.publicationDate, edition: req.body.edition, format: req.body.format, purpose: req.body.purposeOfWriting
      });
    }

    let qualificationsArray = [];
    if (qualifications) {
      try { qualificationsArray = JSON.parse(qualifications); } catch (e) { }
    } else if (qualification) {
      qualificationsArray.push({ qualification, institution, subject });
    }

    const safeParseJson = (val, fallback) => {
      if (!val) return fallback;
      if (typeof val === 'object') return val;
      try {
        const parsedVal = JSON.parse(val);
        return parsedVal && typeof parsedVal === 'object' ? parsedVal : fallback;
      } catch (e) {
        return fallback;
      }
    };

    let photoUrl = req.body.photoUrl || author.photoUrl;
    let paymentScreenshotUrl = req.body.paymentScreenshotUrl || author.paymentScreenshot;
    let qrCodeUrl = req.body.qrCodeUrl || author.qrCodeUrl;
    let covers = safeParseJson(req.body.covers, {});
    let backCovers = safeParseJson(req.body.backCovers, {});

    // Copy existing certificates
    let existingQuals = [];
    try { existingQuals = JSON.parse(author.qualification || '[]'); } catch (e) { }
    qualificationsArray.forEach(q => {
      const eq = existingQuals.find(ex => ex.id === q.id);
      if (eq && eq.certificateUrl) q.certificateUrl = eq.certificateUrl;
    });

    if (Array.isArray(req.files)) {
      for (const file of req.files) {
        if (file.fieldname === 'photo') photoUrl = `/uploads/${file.filename}`;
        if (file.fieldname === 'paymentScreenshot') paymentScreenshotUrl = `/uploads/${file.filename}`;
        if (file.fieldname === 'qrCode') qrCodeUrl = `/uploads/${file.filename}`;
        if (file.fieldname.startsWith('cover_')) {
          const idx = file.fieldname.split('_')[1];
          covers[idx] = `/uploads/${file.filename}`;
        }
        if (file.fieldname.startsWith('backCover_')) {
          const idx = file.fieldname.split('_')[1];
          backCovers[idx] = `/uploads/${file.filename}`;
        }
        if (file.fieldname.startsWith('certificate_')) {
          const certId = file.fieldname.split('_')[1];
          const q = qualificationsArray.find(q => q.id == certId);
          if (q) q.certificateUrl = `/uploads/${file.filename}`;
        }
      }
    }

    const finalQualificationString = JSON.stringify(qualificationsArray);

    const newCleanEmail = email && email.trim() ? email.trim().toLowerCase() : null;
    if (newCleanEmail && author.email && author.email.toLowerCase() !== newCleanEmail) {
      await prisma.user.updateMany({
        where: { email: author.email },
        data: { email: newCleanEmail }
      });
    }

    const wasEditing = author.status === 'Edited' || (author.extraData && author.extraData.hasPendingEdits);
    const hasSubmittedPayment = Boolean(
      (paymentScreenshotUrl && paymentScreenshotUrl !== 'NA' && transactionId && transactionId !== 'NA') ||
      (author.extraData && author.extraData.registrationPaymentStatus === 'Paid')
    );
    const canActivateNow = wasEditing || author.status === 'Active' || author.status === 'Added New Book' || hasSubmittedPayment;
    const nextStatus = canActivateNow ? 'Active' : 'Payment Pending';

    await prisma.author.update({
      where: { id },
      data: {
        name, phone, bio, penName, city, state, instagram, facebook,
        ...(newCleanEmail && { email: newCleanEmail }),
        photoUrl, qrCodeUrl,
        ...(transactionId ? { transactionId } : {}),
        ...(paymentScreenshotUrl ? { paymentScreenshot: paymentScreenshotUrl } : {}),
        qualification: finalQualificationString,
        age: dob, experience, skills, hobbies, whyJoining, aadharNumber, address, district, pincode, dob, skillsJson: (() => { try { return JSON.parse(skills) } catch (e) { return [] } })(), hobbiesJson: (() => { try { return JSON.parse(hobbies) } catch (e) { return [] } })(), qualificationsJson: qualificationsArray,
        ...(groupJoiningDate !== undefined && {
          groupJoiningDate: (() => {
            if (!groupJoiningDate) return null;
            const parsedDate = new Date(groupJoiningDate);
            return isNaN(parsedDate.getTime()) ? null : parsedDate;
          })()
        }),
        status: nextStatus,
        rejectionReason: null,
        extraData: (() => {
          let parsed = { ...(extraData ? safeParseJson(extraData, {}) : safeParseJson(author.extraData, {})) };
          if (linkedin) parsed.linkedin = linkedin;
          if (youtube) parsed.youtube = youtube;
          if (conflictOfInterestSignature) parsed.conflictOfInterestSignature = conflictOfInterestSignature;
          if (agreedToGuidelines !== undefined) parsed.agreedToGuidelines = agreedToGuidelines === 'true' || agreedToGuidelines === true;
          if (agreedToInfoDoc !== undefined) parsed.agreedToInfoDoc = agreedToInfoDoc === 'true' || agreedToInfoDoc === true;
          parsed.hasPendingEdits = false;
          parsed.isReapplied = false;
          parsed.registrationPaymentStatus = canActivateNow ? 'Paid' : 'Unpaid';
          return parsed;
        })()
      }
    });

    const incomingBookIds = booksArray.map(b => parseInt(b.id)).filter(id => !isNaN(id));
    await prisma.book.updateMany({
      where: { authorId: author.id, id: { notIn: incomingBookIds } },
      data: { isArchived: true, status: 'Archived' }
    });

    for (let i = 0; i < booksArray.length; i++) {
      const b = booksArray[i];
      if (!b) continue;
      const bId = parseInt(b.id);
      const existingBook = !isNaN(bId) ? author.books.find(eb => eb.id === bId) : null;
      const parsedMrp = parseFloat(b.mrp);
      const parsedStock = parseInt(b.stock);
      const bookData = {
        title: b.title || existingBook?.title || 'Untitled',
        subtitle: b.subtitle || '',
        genre: b.genre || existingBook?.genre || 'General',
        subGenre: b.subGenre || '',
        synopsis: b.synopsis || existingBook?.synopsis || 'NA',
        purpose: b.purpose || existingBook?.purpose || 'NA',
        pages: parseInt(b.pages) || null,
        mrp: !isNaN(parsedMrp) ? parsedMrp : (existingBook?.mrp ?? 0),
        stock: !isNaN(parsedStock) ? parsedStock : (existingBook?.stock ?? 0),
        language: b.language || existingBook?.language || 'English',
        isbn: b.isbn || '',
        publisher: b.publisher || '',
        publicationDate: b.publicationDate || '',
        edition: b.edition || '',
        format: b.format || '',
        printFormat: b.printFormat || ''
      };
      if (covers[i]) {
        bookData.coverUrl = covers[i];
      }
      if (backCovers[i]) {
        bookData.backCoverUrl = backCovers[i];
      }
      const nextBookStatus = canActivateNow ? 'Approved' : 'Pending';
      if (existingBook) {
        await prisma.book.update({ where: { id: existingBook.id }, data: { ...bookData, status: nextBookStatus } });
      } else {
        await prisma.book.create({ data: { ...bookData, authorId: author.id, status: nextBookStatus } });
      }
    }

    // Send appropriate email
    if (nextStatus === 'Payment Pending') {
      sendAuthorProfileApprovedPaymentEmail({ ...author, name: name || author.name, email: newCleanEmail || author.email, titleCount: Math.max(1, booksArray.length) }).catch(e => console.error('Failed to send profile approval payment email:', e));
    } else {
      const emailContent = wasEditing ? `
        <p>Dear ${author.name},</p>
        <p>Your recent profile updates have been officially <strong>approved</strong> by the Pune Authors' Association editorial team.</p>
        <p>Your updated information is now live on the platform.</p>
      ` : `
        <p>Dear ${author.name},</p>
        <p>Congratulations! Your author profile has been officially approved by the Pune Authors' Association editorial team.</p>
        <p>Your books are now live in the catalogue. You can log in to your dashboard to manage your inventory, track orders, and participate in upcoming events.</p>
        <p>Welcome to the community!</p>
      `;
      if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
        sendNotificationEmail(newCleanEmail || author.email, wasEditing ? "PAA Profile Updates Approved!" : "Welcome to PAA - Your Profile is Approved!", emailWrap(wasEditing ? "Updates Approved" : "Profile Approved", emailContent));
      }
    }

    invalidateAuthorAndAdminCaches(newCleanEmail || author.email, nextStatus === 'Active');
    res.json({ success: true, status: nextStatus });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Approve and update failed', details: error.message });
  }
});

router.post('/api/admin/authors/:id/approve', verifyToken, isAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const existingAuthor = await prisma.author.findUnique({ where: { id } });
    if (!existingAuthor) return res.status(404).json({ error: 'Author not found' });

    let extraData = {};
    if (existingAuthor.extraData) {
      extraData = typeof existingAuthor.extraData === 'string' ? JSON.parse(existingAuthor.extraData) : existingAuthor.extraData;
    }
    const wasEdited = extraData.hasPendingEdits || existingAuthor.status === 'Edited';
    const wasReapplied = extraData.isReapplied;

    const pendingBooksCount = await prisma.book.count({ where: { authorId: id, status: 'Pending' } });
    const isNewBookApproval = pendingBooksCount > 0 && (existingAuthor.status === 'Active' || existingAuthor.status === 'Added New Book') && !wasEdited && !wasReapplied;

    const hasSubmittedPayment = Boolean(
      (existingAuthor.paymentScreenshot && existingAuthor.transactionId && existingAuthor.transactionId !== 'NA') ||
      extraData.registrationPaymentStatus === 'Paid'
    );
    const canActivateNow = wasEdited || isNewBookApproval || existingAuthor.status === 'Active' || hasSubmittedPayment;
    const nextStatus = canActivateNow ? 'Active' : 'Payment Pending';

    extraData.hasPendingEdits = false;
    extraData.originalProfileData = {};
    extraData.isReapplied = false;
    extraData.registrationPaymentStatus = canActivateNow ? 'Paid' : 'Unpaid';

    const author = await prisma.author.update({
      where: { id },
      data: { status: nextStatus, rejectionReason: null, extraData: extraData },
      include: { books: { where: { isArchived: false } } }
    });

    if (canActivateNow) {
      await prisma.book.updateMany({
        where: { authorId: id, status: 'Pending' },
        data: { status: 'Approved' }
      });
    }

    if (nextStatus === 'Payment Pending') {
      sendAuthorProfileApprovedPaymentEmail(author).catch(e => console.error('Failed to send profile approval payment email:', e));
    } else if (isNewBookApproval) {
      const emailContent = `
        <p>Dear ${author.name},</p>
        <p>Great news! Your newly submitted book has been officially <strong>approved</strong> by the Pune Authors' Association editorial team.</p>
        <p>Your book is now live in the catalogue. You can log in to your dashboard to manage your inventory.</p>
      `;
      if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
        sendNotificationEmail(author.email, "New Book Approved - PAA", emailWrap("Book Approved", emailContent));
      }
    } else if (wasEdited || wasReapplied) {
      const emailContent = `
        <p>Dear ${author.name},</p>
        <p>Your recent profile updates have been officially approved by the Pune Authors' Association editorial team.</p>
        <p>Your changes are now live. You can log in to your dashboard to manage your inventory and profile.</p>
      `;
      if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
        sendNotificationEmail(author.email, "Profile Edits Approved!", emailWrap("Edits Approved", emailContent));
      }
    } else {
      const emailContent = `
        <p>Dear ${author.name},</p>
        <p>Congratulations! Your author profile has been officially approved by the Pune Authors' Association editorial team.</p>
        <p>Your books are now live in the catalogue. You can log in to your dashboard to manage your inventory, track orders, and participate in upcoming events.</p>
        <p>Welcome to the community!</p>
      `;
      if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
        sendNotificationEmail(author.email, "Welcome to PAA - Your Profile is Approved!", emailWrap("Profile Approved", emailContent));
      }
    }

    invalidateAuthorAndAdminCaches(author.email, nextStatus === 'Active');
    res.json(author);
  } catch (err) {
    console.error('Author approve error:', err);
    res.status(500).json({ error: 'Failed to approve author' });
  }
});

// Author: Submit registration payment after profile approval
router.post('/api/author/registration/pay', verifyToken, upload.single('paymentScreenshot'), async (req, res) => {
  try {
    const author = await prisma.author.findUnique({ where: { email: req.user.email }, include: { books: { where: { isArchived: false } } } });
    if (!author) return res.status(404).json({ error: 'Author profile not found' });

    const transactionId = req.body.transactionId ? String(req.body.transactionId).trim() : '';
    if (!transactionId) return res.status(400).json({ error: 'Transaction ID / UTR is required.' });
    if (!req.file) return res.status(400).json({ error: 'Payment screenshot is required.' });

    const paymentScreenshot = `/uploads/${req.file.filename}`;
    const titleCount = Math.max(1, author.books?.length || 1);
    const totalFee = 3000 * titleCount;
    let extraData = author.extraData || {};
    if (typeof extraData === 'string') {
      try { extraData = JSON.parse(extraData); } catch (e) { extraData = {}; }
    }
    extraData.registrationPaymentStatus = 'Pending Verification';
    extraData.paymentRejectionReason = null;
    extraData.paymentSubmittedAt = new Date().toISOString();
    extraData.expectedJoiningFee = totalFee;
    extraData.joiningTitleCount = titleCount;

    const updated = await prisma.author.update({
      where: { id: author.id },
      data: {
        transactionId,
        paymentScreenshot,
        status: 'Payment Verification',
        extraData
      }
    });

    if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
      sendNotificationEmail(
        author.email,
        'Joining Fee Payment Submitted - Under Verification',
        emailWrap(
          'Payment Received — Under Verification',
          `<p>Dear <strong>${author.name}</strong>,</p>
           <p>Thank you! We have received your joining fee payment details of <strong>₹${totalFee.toLocaleString('en-IN')}</strong> (Transaction ID: <code>${transactionId}</code>).</p>
           <p>Your payment is currently under verification by our team. Once verified, you will receive a confirmation email and your profile & books will be activated.</p>`
        )
      ).catch(e => console.error('Failed to send author payment receipt email:', e));
    }

    notifyAdminsEmail(
      `Author Membership Payment Submitted: ${author.name}`,
      'Author Payment Verification Needed',
      `<p>Author <strong>${author.name}</strong> (${author.email}) has submitted their ₹${totalFee.toLocaleString('en-IN')} joining fee payment (₹3,000 × ${titleCount} title${titleCount > 1 ? 's' : ''}).</p>
       <p><strong>Transaction ID:</strong> ${transactionId}</p>
       <p>Please log in to the Admin Dashboard to verify the payment screenshot and activate their account.</p>`
    );

    invalidateAuthorAndAdminCaches(author.email, false);
    res.json({ success: true, author: updated });
  } catch (err) {
    console.error('Author registration payment error:', err);
    res.status(500).json({ error: 'Failed to submit registration payment' });
  }
});

// Admin: Verify author registration payment & activate account
router.post('/api/admin/authors/:id/verify-payment', verifyToken, isAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const author = await prisma.author.findUnique({ where: { id } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    let extraData = author.extraData || {};
    if (typeof extraData === 'string') {
      try { extraData = JSON.parse(extraData); } catch (e) { extraData = {}; }
    }
    extraData.registrationPaymentStatus = 'Paid';
    extraData.paymentRejectionReason = null;

    const updated = await prisma.author.update({
      where: { id },
      data: { status: 'Active', rejectionReason: null, extraData }
    });

    await prisma.book.updateMany({
      where: { authorId: id, status: 'Pending' },
      data: { status: 'Approved' }
    });

    if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
      const emailContent = `
        <p>Dear <strong>${author.name}</strong>,</p>
        <p>Great news! Your joining fee payment (Transaction ID: <code>${author.transactionId || '-'}</code>) has been verified and your Pune Authors' Association membership is now <strong>active</strong>.</p>
        <p>Your books are live in the catalogue, and you can log in to your dashboard to manage inventory, track orders, and register for upcoming events.</p>
        <p>Welcome to the community!</p>
      `;
      sendNotificationEmail(author.email, "Welcome to PAA - Membership Activated!", emailWrap("Membership Activated", emailContent))
        .catch(e => console.error('Failed to send welcome email:', e));
    }

    notifyAdminsEmail(
      `Author Payment Verified & Activated: ${author.name}`,
      'Author Payment Verified',
      `<p>Joining fee payment for <strong>${author.name}</strong> (${author.email}) has been verified (Transaction ID: <code>${author.transactionId || '-'}</code>).</p>
       <p>Their author profile and books are now <strong>Active</strong> in the public catalogue.</p>`
    );

    invalidateAuthorAndAdminCaches(author.email, true);
    res.json({ success: true, author: updated });
  } catch (err) {
    console.error('Verify author payment error:', err);
    res.status(500).json({ error: 'Failed to verify author payment' });
  }
});

// Admin: Reject author registration payment so author can re-upload
router.post('/api/admin/authors/:id/reject-payment', verifyToken, isAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const author = await prisma.author.findUnique({ where: { id }, include: { books: { where: { isArchived: false } } } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    const reason = (req.body?.reason && String(req.body.reason).trim()) || 'We could not verify your payment screenshot or Transaction ID.';
    const titleCount = Math.max(1, author.books?.length || 1);
    const totalFeeFormatted = (3000 * titleCount).toLocaleString('en-IN');
    let extraData = author.extraData || {};
    if (typeof extraData === 'string') {
      try { extraData = JSON.parse(extraData); } catch (e) { extraData = {}; }
    }
    extraData.registrationPaymentStatus = 'Rejected';
    extraData.paymentRejectionReason = reason;

    const updated = await prisma.author.update({
      where: { id },
      data: {
        status: 'Payment Pending',
        paymentScreenshot: null,
        transactionId: null,
        extraData
      }
    });

    if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
      const { qrUrl, emailOptions } = getPaymentQrAttachment();
      const emailContent = `
        <p>Dear <strong>${author.name}</strong>,</p>
        <p>Unfortunately, we could not verify your joining fee payment.</p>
        <p style="padding: 10px; background-color: #fef2f2; border-left: 4px solid #ef4444; color: #b91c1c;">
          <strong>Reason:</strong> ${reason}
        </p>
        <p>Please log in to your Author Dashboard to pay <strong>₹${totalFeeFormatted}</strong> (₹3,000 per title × ${titleCount} title${titleCount > 1 ? 's' : ''}) and upload a clear payment screenshot and valid Transaction ID / UTR.</p>
        <div style="text-align: center; margin: 16px 0;">
          <img src="${qrUrl}" alt="UPI QR Code" style="width: 140px; height: 140px; border: 1px solid #e2e8f0; border-radius: 6px; padding: 4px;" />
        </div>
      `;
      sendNotificationEmail(author.email, "Action Required: Registration Payment Verification Failed", emailWrap("Payment Verification Failed", emailContent), emailOptions)
        .catch(e => console.error('Failed to send payment reject email:', e));
    }

    notifyAdminsEmail(
      `Author Payment Rejected: ${author.name}`,
      'Author Payment Rejected',
      `<p>Joining fee payment for <strong>${author.name}</strong> (${author.email}) has been rejected.</p>
       <p><strong>Reason:</strong> ${reason}</p>
       <p>The author has been asked via email to re-upload a valid payment screenshot and Transaction ID.</p>`
    );

    invalidateAuthorAndAdminCaches(author.email, false);
    res.json({ success: true, author: updated });
  } catch (err) {
    console.error('Reject author payment error:', err);
    res.status(500).json({ error: 'Failed to reject author payment' });
  }
});

// 5b. Operations Dashboard - Reject Author (with reason)
router.post('/api/admin/authors/:id/reject', verifyToken, isAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { reason } = req.body;
    const author = await prisma.author.update({
      where: { id },
      data: { status: 'Rejected', rejectionReason: reason || 'No reason provided.' }
    });

    // Send rejection email
    const emailContent = `
      <p>Dear ${author.name},</p>
      <p>We have reviewed your author profile application for the Pune Authors' Association.</p>
      <p>Unfortunately, your application has been rejected at this time for the following reason(s):</p>
      <p style="padding: 10px; background-color: #fef2f2; border-left: 4px solid #ef4444; color: #b91c1c;">
        <strong>${reason || 'No specific reason provided.'}</strong>
      </p>
      <p>Please log in to your dashboard to resolve these issues and update your profile. Once the necessary changes are made, your profile will be re-evaluated.</p>
    `;

    if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
      sendNotificationEmail(author.email, "Action Required: Your PAA Profile Status", emailWrap("Profile Review Update", emailContent));
    }

    notifyAdminsEmail(
      `Author Profile Rejected: ${author.name}`,
      'Author Profile Rejected',
      `<p>Author application for <strong>${author.name}</strong> (${author.email}) has been rejected.</p>
       <p><strong>Reason:</strong> ${reason || 'No specific reason provided.'}</p>`
    );

    invalidateAuthorAndAdminCaches(author.email, false);
    res.json(author);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to reject author' });
  }
});

// Admin: Reject author edits (revert)
router.post('/api/admin/authors/:id/reject-edits', verifyToken, isAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const existingAuthor = await prisma.author.findUnique({ where: { id }, include: { books: { where: { isArchived: false } } } });
    if (!existingAuthor) return res.status(404).json({ error: 'Not found' });

    let currentExtraData = existingAuthor.extraData || {};
    if (typeof currentExtraData === 'string') {
      try { currentExtraData = JSON.parse(currentExtraData); } catch (e) { currentExtraData = {}; }
    }

    let updateData = {};
    if (currentExtraData.originalProfileData) {
      // Only restore specific top-level fields
      const fieldsToRestore = ['name', 'phone', 'bio', 'penName', 'city', 'state', 'instagram', 'facebook', 'photoUrl', 'qrCodeUrl', 'qualification', 'age', 'experience', 'skills', 'hobbies', 'whyJoining', 'aadharNumber', 'address', 'district', 'pincode', 'skillsJson', 'hobbiesJson', 'qualificationsJson'];
      for (const f of fieldsToRestore) {
        if (currentExtraData.originalProfileData[f] !== undefined) {
          updateData[f] = currentExtraData.originalProfileData[f];
        }
      }

      if (currentExtraData.originalProfileData.books) {
        const originalBooks = currentExtraData.originalProfileData.books;
        const currentBooks = await prisma.book.findMany({ where: { authorId: id } });
        const originalBookIds = originalBooks.map(b => b.id);

        await prisma.book.updateMany({
          where: { authorId: id, id: { notIn: originalBookIds } },
          data: { isArchived: true, status: 'Archived' }
        });

        for (const ob of originalBooks) {
          const { id: bookId, authorId, createdAt, updatedAt, ...bookDataToRestore } = ob;
          const exists = currentBooks.find(b => b.id === bookId);
          if (exists) {
            await prisma.book.update({ where: { id: bookId }, data: bookDataToRestore });
          } else {
            await prisma.book.create({ data: { ...bookDataToRestore, authorId: id } });
          }
        }
      }
    }

    currentExtraData.hasPendingEdits = false;
    currentExtraData.editedProfileFields = [];
    currentExtraData.originalProfileData = {};

    const author = await prisma.author.update({
      where: { id },
      data: {
        ...updateData,
        status: 'Active',
        extraData: currentExtraData
      }
    });

    const { reason } = req.body || {};

    // Email notification
    const emailContent = `
      <p>Dear ${author.name},</p>
      <p>Your recent profile edits could not be approved and have been reverted to their previous state.</p>
      ${reason ? `<p><strong>Admin Note:</strong> ${reason}</p>` : ''}
      <p>Please review your information and try submitting again if needed.</p>
    `;
    if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
      sendNotificationEmail(author.email, "Profile Edits Rejected", emailWrap("Edits Rejected", emailContent));
    }

    res.json(author);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to reject edits' });
  }
});


// Admin: Update single author events organised count
router.put('/api/admin/authors/:id/events-organised', verifyToken, isAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const count = parseInt(req.body.eventsOrganisedCount, 10);
    if (isNaN(id) || isNaN(count) || count < 0) {
      return res.status(400).json({ error: 'Valid author ID and non-negative eventsOrganisedCount are required' });
    }

    const author = await prisma.author.findUnique({ where: { id } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    let currentExtraData = typeof author.extraData === 'string' ? (() => { try { return JSON.parse(author.extraData || '{}'); } catch (e) { return {}; } })() : (author.extraData || {});
    currentExtraData.eventsOrganisedCount = count;
    currentExtraData.organizedEventsCount = count;

    const updated = await prisma.author.update({
      where: { id },
      data: { extraData: currentExtraData }
    });

    if (typeof clearCacheByPattern === 'function') {
      clearCacheByPattern('admin:authors');
      clearCacheByPattern(`author:dashboard:${author.email}`);
    }

    res.json({ success: true, authorId: id, eventsOrganisedCount: count });
  } catch (err) {
    console.error('[PUT /api/admin/authors/:id/events-organised]', err);
    res.status(500).json({ error: 'Failed to update events organised count' });
  }
});

// Admin: Batch update authors events organised count
router.put('/api/admin/authors/batch-events-organised', verifyToken, isAdmin, async (req, res) => {
  try {
    const { updates } = req.body;
    if (!Array.isArray(updates)) {
      return res.status(400).json({ error: 'Updates must be an array of { authorId, eventsOrganisedCount }' });
    }

    for (const item of updates) {
      const authorId = parseInt(item.authorId, 10);
      const count = parseInt(item.eventsOrganisedCount, 10);
      if (isNaN(authorId) || isNaN(count) || count < 0) continue;

      const author = await prisma.author.findUnique({ where: { id: authorId } });
      if (!author) continue;

      let currentExtraData = typeof author.extraData === 'string' ? (() => { try { return JSON.parse(author.extraData || '{}'); } catch (e) { return {}; } })() : (author.extraData || {});
      currentExtraData.eventsOrganisedCount = count;
      currentExtraData.organizedEventsCount = count;

      await prisma.author.update({
        where: { id: authorId },
        data: { extraData: currentExtraData }
      });
    }

    if (typeof clearCacheByPattern === 'function') {
      clearCacheByPattern('admin:authors');
      clearCacheByPattern('author:dashboard:');
    }

    res.json({ success: true, updatedCount: updates.length });
  } catch (err) {
    console.error('[PUT /api/admin/authors/batch-events-organised]', err);
    res.status(500).json({ error: 'Failed to batch update events organised count' });
  }
});


// Admin: Edit author profile (bio, name, phone, whatsapp, etc. and books)
router.put('/api/admin/authors/:id', verifyToken, isAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { name, email, bio, phone, whatsapp, penName, city, state, address, aadharNumber, qualification, age, experience, skills, hobbies, instagram, facebook, whyJoining, books, district, pincode, dob, groupJoiningDate } = req.body;
    const existingAuthor = await prisma.author.findUnique({ where: { id } });
    let currentExtraData = existingAuthor.extraData || {};
    if (typeof currentExtraData === 'string') {
      try { currentExtraData = JSON.parse(currentExtraData); } catch (e) { currentExtraData = {}; }
    }
    const newCleanEmail = email !== undefined && email.trim() ? email.trim().toLowerCase() : null;
    if (newCleanEmail && existingAuthor.email && existingAuthor.email.toLowerCase() !== newCleanEmail) {
      await prisma.user.updateMany({
        where: { email: existingAuthor.email },
        data: { email: newCleanEmail }
      });
    }

    const author = await prisma.author.update({
      where: { id },
      data: {
        ...(name !== undefined && { name }),
        ...(newCleanEmail && { email: newCleanEmail }),
        ...(bio !== undefined && { bio }),
        ...(phone !== undefined && { phone }),
        // whatsapp field removed
        ...(penName !== undefined && { penName }),
        ...(city !== undefined && { city }),
        ...(state !== undefined && { state }),
        ...(address !== undefined && { address }),
        ...(aadharNumber !== undefined && { aadharNumber }),
        ...(qualification !== undefined && { qualification }),
        ...(age !== undefined && { age }),
        ...(experience !== undefined && { experience }),
        ...(skills !== undefined && { skills }),
        ...(hobbies !== undefined && { hobbies }),
        ...(instagram !== undefined && { instagram }),
        ...(facebook !== undefined && { facebook }),
        ...(whyJoining !== undefined && { whyJoining }),
        ...(district !== undefined && { district }),
        ...(pincode !== undefined && { pincode }),
        ...(dob !== undefined && { dob }),
        ...(skills !== undefined && { skillsJson: (() => { try { return JSON.parse(skills) } catch (e) { return [] } })() }),
        ...(hobbies !== undefined && { hobbiesJson: (() => { try { return JSON.parse(hobbies) } catch (e) { return [] } })() }),
        ...(groupJoiningDate !== undefined && { groupJoiningDate: groupJoiningDate ? new Date(groupJoiningDate) : null }),
        extraData: currentExtraData
      }
    });

    if (books && Array.isArray(books)) {
      for (const b of books) {
        if (b.id) {
          await prisma.book.update({
            where: { id: parseInt(b.id) },
            data: {
              title: b.title,
              subtitle: b.subtitle,
              genre: b.genre,
              subGenre: b.subGenre,
              mrp: b.mrp ? parseFloat(b.mrp) : undefined,
              language: b.language,
              format: b.format,
              printFormat: b.printFormat,
              pages: b.pages ? parseInt(b.pages) : undefined,
              publisher: b.publisher,
              isbn: b.isbn,
              publicationDate: b.publicationDate,
              synopsis: b.synopsis,
              purpose: b.purpose,
              stock: b.stock ? parseInt(b.stock) : undefined
            }
          });
        }
      }
    }

    deleteCatalogueCache();
    invalidateCache('books');
    invalidateCache('adminAuthors');
    invalidateCache('public-stats');
    invalidateCache('admin:dashboard-stats');
    if (author.email) {
      invalidateCache(`author:dashboard:${author.email}`);
      invalidateCache(`author:events:${author.email}`);
      invalidateCache(`authorData_${author.email}`);
    }
    res.json(author);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update author' });
  }
});

// Admin Dashboard Overview Stats
// Public Stats for Landing/Registration Pages
router.get('/api/impact-stats', async (req, res) => {
  const cached = getCache('impact:stats');
  if (cached) return res.json(cached);

  try {
    const events = await prisma.event.findMany({
      where: { isArchived: false },
      include: {
        eventAuthors: true,
        posOrders: {
          where: { paymentStatus: 'CONFIRMED' },
          include: { items: true }
        }
      }
    });

    let totalFairs = 0;
    let totalFairsBooks = 0;
    let totalLiteraryEvents = 0;
    let totalLiteraryBooks = 0;

    events.forEach(evt => {
      let booksSold = evt.aggSold != null
        ? evt.aggSold
        : ((evt.eventBooks?.reduce((s, eb) => s + (eb.soldStock || 0), 0) || 0) ||
           (evt.eventAuthors?.reduce((s, ea) => s + (ea.manualTotalSold || 0), 0) || 0) ||
           (evt.posOrders?.reduce((s, o) => s + (o.items?.reduce((is, it) => is + (it.quantity || 0), 0) || 0), 0) || 0));

      const name = (evt.name || '').toLowerCase();
      const isBookFair = evt.category === 'Book Fair' ||
        name.includes('book fair') ||
        name.includes('srinagar') ||
        name.includes('dehradun') ||
        name.includes('bengali mela') ||
        name.includes('diwali stall');

      if (isBookFair) {
        totalFairs++;
        totalFairsBooks += booksSold;
      } else {
        totalLiteraryEvents++;
        totalLiteraryBooks += booksSold;
      }
    });

    const totalAirportLibraries = await prisma.library.count({
      where: { isArchived: false, type: { in: ['Airport Library', 'airport', 'Airport'] } }
    });

    const donationBooks = await prisma.donationBook.findMany({
      include: {
        registration: {
          include: {
            announcement: {
              include: { library: true }
            }
          }
        }
      }
    });

    let airportBooksDonatedSum = 0;
    donationBooks.forEach(b => {
      const lib = b.registration?.announcement?.library;
      if (!lib || (lib.type === 'Airport Library' || lib.type === 'airport' || lib.type === 'Airport')) {
        airportBooksDonatedSum += (b.quantityDonated || 0);
      }
    });

    const totalLibraryBooks = airportBooksDonatedSum > 1500 ? airportBooksDonatedSum : 1500;

    const result = {
      totalFairs,
      totalFairsBooks,
      totalLiteraryEvents,
      totalLiteraryBooks,
      totalLibraries: totalAirportLibraries,
      totalAirportLibraries,
      totalLibraryBooks
    };

    setCache('impact:stats', result, 1000 * 60 * 5); // cache for 5 mins
    res.json(result);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to fetch public stats' });
  }
});

router.get('/api/admin/dashboard-stats', verifyToken, isAdmin, async (req, res) => {
  const cached = getCache('admin:dashboard-stats');
  if (cached) return res.json(cached);
  try {
    const [
      totalAuthors,
      totalBooks,
      eventParticipations,
      pendingEventRegistrations,
      allDbEvents,
      activeAnnouncements
    ] = await Promise.all([
      prisma.author.count(),
      prisma.book.count(),
      prisma.eventAuthor.count({ where: { optInStatus: 'Registered' } }),
      prisma.eventAuthor.count({ where: { optInStatus: 'Pending Approval' } }),
      prisma.event.findMany({ where: { isArchived: false }, select: { id: true, name: true, eventType: true } }),
      prisma.donationAnnouncement.findMany({
        where: { isArchived: false, visibility: { not: 'Draft' } },
        include: { library: true }
      })
    ]);

    const initiatedAirportLibIds = new Set();
    const initiatedOtherLibIds = new Set();

    activeAnnouncements.forEach(a => {
      const lib = a.library;
      if (!lib || lib.isArchived) return;
      const isAirport = lib.type === 'Airport Library' || 
                        (lib.type || '').toLowerCase().includes('airport') || 
                        (lib.name || '').toLowerCase().includes('airport') || 
                        (a.title || '').toLowerCase().includes('airport');
      if (isAirport) {
        initiatedAirportLibIds.add(lib.id);
      } else {
        initiatedOtherLibIds.add(lib.id);
      }
    });

    const totalAirportLibraries = initiatedAirportLibIds.size;
    const totalOtherLibraries = initiatedOtherLibIds.size;
    const totalLibraries = totalAirportLibraries + totalOtherLibraries;

    const totalEvents = allDbEvents.length;
    let totalBookFairs = 0;
    let totalLiteraryEvents = 0;
    allDbEvents.forEach(evt => {
      const name = (evt.name || '').toLowerCase();
      const isBookFair = evt.eventType === 'Book Fair' || name.includes('book fair') || name.includes('fair') || name.includes('srinagar') || name.includes('dehradun') || name.includes('bengali mela') || name.includes('diwali stall');
      if (isBookFair) totalBookFairs++;
      else totalLiteraryEvents++;
    });

    // 1. Total Revenue & Total Books Sold (Unified Platform Aggregation)
    const [webAgg, allEventsForStats, webItemsAgg] = await Promise.all([
      prisma.order.aggregate({
        _sum: { amount: true },
        where: { status: { in: ['Completed', 'Delivered', 'Shipped', 'Dispatched'] } }
      }),
      prisma.event.findMany({
        where: { isArchived: false, status: { notIn: ['Proposed', 'Rejected', 'Pending Approval'] } },
        select: {
          id: true,
          aggRevenue: true,
          aggSold: true,
          status: true,
          eventBooks: {
            where: { isArchived: false },
            select: { bookId: true, soldStock: true, overrideMrp: true, book: { select: { mrp: true } } }
          },
          eventAuthors: {
            select: { manualTotalSold: true, manualTotalRevenue: true }
          },
          posOrders: {
            where: { paymentStatus: 'CONFIRMED' },
            select: { totalAmount: true, items: { select: { bookId: true, quantity: true, price: true } } }
          }
        }
      }),
      prisma.orderItem.aggregate({
        _sum: { quantity: true },
        where: {
          order: { status: { in: ['Completed', 'Delivered', 'Shipped', 'Dispatched'] } },
          status: { notIn: ['Cancelled', 'Rejected'] }
        }
      })
    ]);

    let webRevenue = webAgg._sum.amount || 0;
    let eventsRevenue = 0;
    let eventsBooksSold = 0;
    allEventsForStats.forEach(evt => {
      const { sold, revenue } = computeEventRevenueAndSold(evt);
      eventsBooksSold += (Number(sold) || 0);
      eventsRevenue += (Number(revenue) || 0);
    });

    const totalRevenue = webRevenue + eventsRevenue;
    const totalBooksSold = (webItemsAgg._sum.quantity || 0) + eventsBooksSold;

    // 2. Revenue Data (Last 6 Months)
    // We can use Prisma groupBy or queryRaw. To be safe across DBs, we'll fetch only date & amount for web orders
    // which is much lighter than fetching deep relations.
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 5);
    sixMonthsAgo.setDate(1);
    sixMonthsAgo.setHours(0, 0, 0, 0);

    const recentOrders = await prisma.orderItem.findMany({
      where: {
        order: { status: { in: ['Completed', 'Delivered', 'Shipped', 'Dispatched'] } },
        status: { notIn: ['Cancelled', 'Rejected'] },
        createdAt: { gte: sixMonthsAgo }
      },
      select: { quantity: true, book: { select: { mrp: true } }, createdAt: true }
    });

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const revenueDataMap = {};
    const today = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
      const key = `${monthNames[d.getMonth()]} ${d.getFullYear()}`;
      revenueDataMap[key] = { month: monthNames[d.getMonth()], revenue: 0, authors: 0 };
    }

    recentOrders.forEach(o => {
      const d = new Date(o.createdAt);
      const key = `${monthNames[d.getMonth()]} ${d.getFullYear()}`;
      if (revenueDataMap[key]) {
        revenueDataMap[key].revenue += (o.quantity * (o.book?.mrp || 0));
      }
    });
    const revenueData = Object.values(revenueDataMap);

    // 3. Top Customers
    // Using raw SQL is fastest for complex aggregations, but since SQLite/Postgres might differ,
    // we use Prisma groupBy. Prisma groupBy requires select/where.
    const topCustomersGrouped = await prisma.order.groupBy({
      by: ['customerEmail', 'customerName'],
      where: { customerEmail: { not: null }, status: { in: ['Completed', 'Delivered', 'Shipped', 'Dispatched'] } },
      _sum: { amount: true },
      _count: { id: true },
      orderBy: { _sum: { amount: 'desc' } },
      take: 10
    });
    const topCustomers = topCustomersGrouped.map(c => ({
      email: c.customerEmail,
      name: c.customerName,
      totalSpent: c._sum.amount || 0,
      ordersCount: c._count.id
    }));

    // 4. Sales by Author, Genre, Books
    // For this, we'll fetch only the needed fields from OrderItem instead of the entire Order object
    const orderItems = await prisma.orderItem.findMany({
      where: {
        order: { status: { in: ['Completed', 'Delivered', 'Shipped', 'Dispatched'] } }
      },
      select: {
        quantity: true,
        book: {
          select: { title: true, genre: true, mrp: true, author: { select: { name: true } } }
        }
      }
    });

    const salesByAuthorMap = {};
    const salesByGenreMap = {};
    const bookSalesMap = {};

    orderItems.forEach(item => {
      if (!item.book) return;
      const authorName = item.book.author?.name || 'Unknown';
      const genre = item.book.genre || 'Other';
      const bookTitle = item.book.title;
      const itemRev = item.quantity * item.book.mrp;

      if (!salesByAuthorMap[authorName]) salesByAuthorMap[authorName] = { name: authorName, revenue: 0, units: 0 };
      salesByAuthorMap[authorName].revenue += itemRev;
      salesByAuthorMap[authorName].units += item.quantity;

      if (!salesByGenreMap[genre]) salesByGenreMap[genre] = { name: genre, revenue: 0, units: 0 };
      salesByGenreMap[genre].revenue += itemRev;
      salesByGenreMap[genre].units += item.quantity;

      if (!bookSalesMap[bookTitle]) bookSalesMap[bookTitle] = { title: bookTitle, author: authorName, revenue: 0, units: 0 };
      bookSalesMap[bookTitle].revenue += itemRev;
      bookSalesMap[bookTitle].units += item.quantity;
    });


    // 5. Event Sales (POS and Manual)
    const eventSalesMap = {};

    const posItems = await prisma.posOrderItem.findMany({
      where: { posOrder: { paymentStatus: 'CONFIRMED' } },
      select: {
        quantity: true,
        price: true,
        book: {
          select: { title: true, genre: true, mrp: true, author: { select: { name: true } } }
        },
        posOrder: { select: { event: { select: { name: true } } } }
      }
    });

    posItems.forEach(item => {
      if (item.book) {
        const authorName = item.book.author?.name || 'Unknown';
        const genre = item.book.genre || 'Other';
        const bookTitle = item.book.title;
        const itemRev = item.quantity * (item.price || item.book.mrp || 0);

        if (!salesByAuthorMap[authorName]) salesByAuthorMap[authorName] = { name: authorName, revenue: 0, units: 0 };
        salesByAuthorMap[authorName].revenue += itemRev;
        salesByAuthorMap[authorName].units += item.quantity;

        if (!salesByGenreMap[genre]) salesByGenreMap[genre] = { name: genre, revenue: 0, units: 0 };
        salesByGenreMap[genre].revenue += itemRev;
        salesByGenreMap[genre].units += item.quantity;

        if (!bookSalesMap[bookTitle]) bookSalesMap[bookTitle] = { title: bookTitle, author: authorName, revenue: 0, units: 0 };
        bookSalesMap[bookTitle].revenue += itemRev;
        bookSalesMap[bookTitle].units += item.quantity;
      }
    });

    posItems.forEach(item => {
      if (!item.posOrder || !item.posOrder.event) return;
      const eventName = item.posOrder.event.name;
      if (!eventSalesMap[eventName]) eventSalesMap[eventName] = { name: eventName, booksSold: 0 };
      eventSalesMap[eventName].booksSold += item.quantity;
    });

    const manualSalesBooks = await prisma.eventAuthor.findMany({
      where: { manualTotalSold: { gt: 0 } },
      select: { manualTotalSold: true, manualTotalRevenue: true, author: { select: { name: true } }, event: { select: { name: true } } }
    });
    manualSalesBooks.forEach(item => {
      if (item.author) {
        const authorName = item.author.name;
        if (!salesByAuthorMap[authorName]) salesByAuthorMap[authorName] = { name: authorName, revenue: 0, units: 0 };
        salesByAuthorMap[authorName].units += item.manualTotalSold;
        salesByAuthorMap[authorName].revenue += (item.manualTotalRevenue || 0);
      }

      if (!item.event) return;
      const eventName = item.event.name;
      if (!eventSalesMap[eventName]) eventSalesMap[eventName] = { name: eventName, booksSold: 0 };
      eventSalesMap[eventName].booksSold += item.manualTotalSold;
    });

    const soldEventBooks = await prisma.eventBook.findMany({
      where: { soldStock: { gt: 0 } },
      select: {
        soldStock: true,
        overrideMrp: true,
        book: { select: { title: true, genre: true, mrp: true, author: { select: { name: true } } } },
        event: { select: { name: true } },
        authorId: true,
        eventId: true
      }
    });

    soldEventBooks.forEach(item => {
      if (!item.book) return;
      const qty = item.soldStock;
      const price = item.overrideMrp || item.book.mrp || 0;
      const itemRev = qty * price;
      const authorName = item.book.author?.name || 'Unknown';
      const genre = item.book.genre || 'Other';
      const bookTitle = item.book.title;

      if (!salesByAuthorMap[authorName]) salesByAuthorMap[authorName] = { name: authorName, revenue: 0, units: 0 };
      salesByAuthorMap[authorName].revenue += itemRev;
      salesByAuthorMap[authorName].units += qty;

      if (!salesByGenreMap[genre]) salesByGenreMap[genre] = { name: genre, revenue: 0, units: 0 };
      salesByGenreMap[genre].revenue += itemRev;
      salesByGenreMap[genre].units += qty;

      if (!bookSalesMap[bookTitle]) bookSalesMap[bookTitle] = { title: bookTitle, author: authorName, revenue: 0, units: 0 };
      bookSalesMap[bookTitle].revenue += itemRev;
      bookSalesMap[bookTitle].units += qty;

      if (item.event) {
        const eventName = item.event.name;
        if (!eventSalesMap[eventName]) eventSalesMap[eventName] = { name: eventName, booksSold: 0 };
        eventSalesMap[eventName].booksSold += qty;
      }
    });

    const salesByAuthor = Object.values(salesByAuthorMap).sort((a, b) => b.units - a.units);
    const salesByGenre = Object.values(salesByGenreMap).sort((a, b) => b.units - a.units);
    const topSellingBooks = Object.values(bookSalesMap).sort((a, b) => b.units - a.units).slice(0, 10);
    const allEvents = await prisma.event.findMany({ select: { name: true } });
    allEvents.forEach(evt => {
      if (!eventSalesMap[evt.name]) eventSalesMap[evt.name] = { name: evt.name, booksSold: 0 };
    });
    const eventSalesData = Object.values(eventSalesMap);

    // 6. Quick Alerts & Activities
    const lowStockAlerts = await prisma.book.findMany({
      where: { stock: { lt: 10 } },
      include: { author: true, reviews: { select: { rating: true } } },
      take: 20
    });

    const [recentAuthors, latestOrders, recentEvents] = await Promise.all([
      prisma.author.findMany({ orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, name: true, createdAt: true } }),
      prisma.order.findMany({ orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, amount: true, customerName: true, createdAt: true } }),
      prisma.eventAuthor.findMany({ orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, createdAt: true, author: { select: { name: true } }, event: { select: { name: true } } } })
    ]);

    const activities = [
      ...recentAuthors.map(a => ({ id: `auth-${a.id}`, action: 'New Author Registration', subject: a.name, createdAt: a.createdAt, type: 'author' })),
      ...latestOrders.map(o => ({ id: `ord-${o.id}`, action: 'Order Received', subject: `INR ${o.amount} from ${o.customerName}`, createdAt: o.createdAt, type: 'order' })),
      ...recentEvents.map(e => ({ id: `evt-${e.id}`, action: 'Event RSVP', subject: `${e.author?.name || 'Author'} joined ${e.event?.name || 'Event'}`, createdAt: e.createdAt, type: 'event' }))
    ];
    activities.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const recentActivities = activities.slice(0, 8);

    // Helper function for aggregate status calculation
    function getOrderAggregateStatus(ord) {
      const { status: ordStatus, items } = ord;
      if (ordStatus === 'Cancelled') return 'Cancelled';
      if (ordStatus === 'Payment Not Received') return 'Payment Failed';

      if (items && items.length > 0) {
        const allCompleted = items.every(it => it.status === 'Completed' || it.status === 'Delivered');
        const anyDispatched = items.some(it => it.status === 'Dispatched' || it.status === 'Completed' || it.status === 'Delivered');
        const anyAccepted = items.some(it => it.status === 'Accepted');
        const anyRejected = items.some(it => it.status === 'Rejected');

        if (allCompleted) return 'Delivered';
        if (anyDispatched) return 'Dispatched';
        if (anyAccepted) return 'Accepted';
        if (anyRejected) return 'Rejected';
      }

      if (ordStatus === 'Pending Verification' || ordStatus === 'Pending') {
        return 'Pending Verification';
      }

      return ordStatus || 'Pending';
    }

    const allOrdersForKPI = await prisma.order.findMany({
      include: { items: true }
    });

    let globalSuccessfulOrders = 0;
    let globalPendingOrders = 0;
    let globalDispatchedOrders = 0;

    allOrdersForKPI.forEach(ord => {
      const statusText = getOrderAggregateStatus(ord);
      if (statusText === 'Delivered') {
        globalSuccessfulOrders++;
      } else if (statusText === 'Pending Verification') {
        globalPendingOrders++;
      } else if (statusText === 'Dispatched') {
        globalDispatchedOrders++;
      }
    });

    const uniqueCustomersData = await prisma.order.groupBy({
      by: ['customerEmail'],
      _count: { id: true },
      where: { customerEmail: { not: null } }
    });
    const globalTotalCustomers = uniqueCustomersData.length;

    const result = {
      totalAuthors, totalBooks, eventParticipations, totalRevenue, totalBooksSold, revenueData, recentActivities,
      salesByAuthor, salesByGenre, topSellingBooks, topCustomers, lowStockAlerts, eventSalesData, pendingEventRegistrations,
      globalSuccessfulOrders, globalPendingOrders, globalDispatchedOrders, globalTotalCustomers,
      totalEvents, totalBookFairs, totalLiteraryEvents, totalLibraries, totalAirportLibraries, totalOtherLibraries
    };

    setCache('admin:dashboard-stats', result, 45 * 1000);
    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed' });
  }
});

// Admin Books
router.get('/api/admin/books', verifyToken, isAdmin, async (req, res) => {
  try {
    const books = await prisma.book.findMany({
      where: {
        author: {
          status: 'Active'
        },
        isArchived: false
      },
      include: { author: true, orderItems: { include: { order: true } } }
    });
    const mapped = books.map(b => {
      const sales = b.orderItems.filter(item => ['Completed', 'Dispatched', 'Delivered', 'Shipped'].includes(item.order.status)).reduce((sum, item) => sum + item.quantity, 0);
      return {
        ...b,
        authorName: b.author.name,
        isbn: b.isbn || '',
        sales
      };
    });
    res.json(mapped);
  } catch (err) {
    res.status(500).json({ error: 'Failed' });
  }
});

router.delete('/api/admin/books/:id', verifyToken, isAdmin, async (req, res) => {
  try {
    await prisma.book.update({
      where: { id: parseInt(req.params.id) },
      data: { isArchived: true, status: 'Archived' }
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed' });
  }
});

// Admin: Edit book details (title, genre, subGenre, mrp, stock, synopsis)
router.put('/api/admin/books/:id', verifyToken, isAdmin, async (req, res) => {
  try {
    const { title, genre, subGenre, mrp, stock, synopsis } = req.body;
    const book = await prisma.book.update({
      where: { id: parseInt(req.params.id) },
      data: {
        ...(title !== undefined && { title }),
        ...(genre !== undefined && { genre }),
        ...(subGenre !== undefined && { subGenre: subGenre || null }),
        ...(mrp !== undefined && { mrp: parseFloat(mrp) }),
        ...(stock !== undefined && { stock: parseInt(stock) }),
        ...(synopsis !== undefined && { synopsis }),
      }
    });
    res.json(book);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update book' });
  }
});


router.post('/api/admin/books/:id/approve', verifyToken, isAdmin, async (req, res) => {
  try {
    const book = await prisma.book.update({
      where: { id: parseInt(req.params.id) },
      data: { status: 'Approved', rejectionReason: null },
      include: { author: true }
    });

    if (book.authorId) {
      const remainingPending = await prisma.book.count({
        where: { authorId: book.authorId, status: 'Pending', id: { not: book.id } }
      });
      if (remainingPending === 0 && book.author && book.author.status === 'Added New Book') {
        await prisma.author.update({
          where: { id: book.authorId },
          data: { status: 'Active' }
        });
      }
    }

    if (typeof deleteCatalogueCache === 'function') deleteCatalogueCache();
    invalidateCache('books');
    invalidateCache('adminAuthors');
    invalidateCache('admin:dashboard-stats');
    if (book.author && book.author.email) {
      invalidateCache(`author:dashboard:${book.author.email}`);
    }

    if (book.author && book.author.email) {
      try {
        const authorHtml = emailWrap(
          "Book Approved!",
          `<p>Dear ${book.author.name || 'Author'},</p>
           <p>Great news! Your newly added book, <strong>${book.title}</strong>, has been approved.</p>
           <p>The catalogue is updated and your book is now live on the website.</p>`,
          { showDashboard: true }
        );
        await sendNotificationEmail(book.author.email, "Your Book is Approved & Live", authorHtml);
      } catch (emailErr) {
        console.error("Failed to send approval email to author:", emailErr);
      }
    }

    res.json(book);
  } catch (err) {
    res.status(500).json({ error: 'Failed to approve book' });
  }
});

router.post('/api/admin/books/:id/reject', verifyToken, isAdmin, async (req, res) => {
  try {
    const { reason } = req.body;
    const book = await prisma.book.update({
      where: { id: parseInt(req.params.id) },
      data: { status: 'Rejected', rejectionReason: reason || "No reason provided." }
    });
    res.json(book);
  } catch (err) {
    res.status(500).json({ error: 'Failed to reject book' });
  }
});

// Admin Activities
router.get('/api/admin/activities', verifyToken, isAdmin, async (req, res) => {
  try {
    const activities = await prisma.activity.findMany({
      include: { registrations: true },
      orderBy: { createdAt: 'desc' }
    });
    const mapped = activities.map(act => ({
      ...act,
      registeredAuthors: act.registrations.length,
      color: act.status === 'Completed' ? 'bg-[#5bc0de]' : 'bg-[#5cb85c]'
    }));
    res.json(mapped);
  } catch (err) {
    res.status(500).json({ error: 'Failed' });
  }
});

router.post('/api/admin/activities', verifyToken, isAdmin, async (req, res) => {
  try {
    const { name, date, location, type } = req.body;
    const act = await prisma.activity.create({
      data: { name, date, city: location, type, charges: 0, status: 'Upcoming' }
    });
    res.json(act);
  } catch (err) {
    res.status(500).json({ error: 'Failed' });
  }
});

// --- NEW AUTHOR DASHBOARD ROUTES ---

// Admin Get Specific Author Dashboard Data
router.get('/api/admin/authors/:id/dashboard-data', verifyToken, isAdmin, async (req, res) => {
  try {
    const authorProfile = await prisma.author.findUnique({
      where: { id: parseInt(req.params.id) },
      include: {
        books: { where: { isArchived: false }, include: { reviews: true } },
        eventRegistrations: {
          include: { activity: true }
        }
      }
    });

    if (!authorProfile) return res.status(404).json({ error: 'Author profile not found' });

    let authorOrders = [];
    if (authorProfile.books.length > 0) {
      const bookIds = authorProfile.books.map(b => b.id);
      const orderItems = await prisma.orderItem.findMany({
        where: { bookId: { in: bookIds } },
        include: { order: true, book: true },
        orderBy: { createdAt: 'desc' }
      });

      authorOrders = orderItems.map(item => ({
        id: item.id,
        orderId: item.order.id,
        isBulk: item.order.isBulk || false,
        orderStatus: item.order.status,
        customerName: item.order.customerName,
        customerPhone: item.order.customerPhone,
        customerEmail: item.order.customerEmail,
        address: item.order.address,
        bookTitle: item.book.title,
        quantity: item.quantity,
        amount: (item.book.mrp * item.quantity),
        status: item.status,
        trackingNumber: item.trackingNumber,
        paymentScreenshot: item.order.paymentScreenshot,
        paymentVerified: item.order.status === 'Completed',
        paymentFailed: item.order.status === 'Payment Not Received',
        createdAt: item.createdAt,
        dispatchedAt: item.dispatchedAt,
        deliveredAt: item.deliveredAt,
        date: item.createdAt.toISOString().split('T')[0]
      }));
    }

    res.json({ authorProfile, authorOrders });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch author dashboard data' });
  }
});

router.post('/api/author/reapply', verifyToken, async (req, res) => {
  try {
    const { name, phone, bio, whatsapp, penName, city, state, address, aadharNumber, qualification, institution, subject, age, experience, skills, hobbies, transactionId, extraData } = req.body;
    let updateData = { status: 'Pending', rejectionReason: null };

    if (name !== undefined) updateData.name = name;
    if (phone !== undefined) updateData.phone = phone;
    if (bio !== undefined) updateData.bio = bio;
    // whatsapp field removed
    if (penName !== undefined) updateData.penName = penName;
    if (city !== undefined) updateData.city = city;
    if (state !== undefined) updateData.state = state;
    if (address !== undefined) updateData.address = address;
    if (aadharNumber !== undefined) updateData.aadharNumber = aadharNumber;
    if (qualification !== undefined) updateData.qualification = qualification;
    if (institution !== undefined) updateData.institution = institution;
    if (subject !== undefined) updateData.subject = subject;
    if (age !== undefined) updateData.age = age;
    if (experience !== undefined) updateData.experience = experience;
    if (skills !== undefined) updateData.skills = skills;
    if (hobbies !== undefined) updateData.hobbies = hobbies;
    if (transactionId !== undefined) updateData.transactionId = transactionId;
    if (extraData !== undefined) updateData.extraData = extraData;

    const author = await prisma.author.update({
      where: { email: req.user.email },
      data: updateData
    });

    notifyAdminsEmail(
      `Author Re-application Pending Review: ${author.name}`,
      'Author Re-application',
      `<p>Author <strong>${author.name}</strong> (${author.email}) has updated their application details.</p>
       <p>Their profile is now <strong>Pending</strong> admin review.</p>
       <p>Please log in to the admin dashboard to review and approve the changes.</p>`
    );

    invalidateAuthorAndAdminCaches(req.user.email);
    res.json(author);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to reapply' });
  }
});

// Get Author Dashboard Data
router.get('/api/author/dashboard-data', verifyToken, async (req, res) => {
  const cacheKey = `author:dashboard:${req.user.email}`;
  if (!req.query.t) {
    const cached = getCache(cacheKey);
    if (cached) return res.json(cached);
  }
  try {
    const authorProfile = await prisma.author.findUnique({
      where: { email: req.user.email },
      include: {
        books: { where: { isArchived: false }, include: { reviews: true } },
        eventRegistrations: {
          include: { activity: true }
        }
      }
    });

    if (!authorProfile) return res.status(404).json({ error: 'Author profile not found' });

    // If there are pending edits, overlay the original profile data so the dashboard reflects the approved state
    if (authorProfile.extraData) {
      let ed = authorProfile.extraData;
      if (typeof ed === 'string') {
        try { ed = JSON.parse(ed); } catch (e) { ed = {}; }
      }
      if (ed.hasPendingEdits && ed.originalProfileData) {
        const { books: _originalBooks, ...originalFields } = ed.originalProfileData;
        Object.assign(authorProfile, originalFields);
        // Keep using the current live (non-archived) books from DB — do NOT restore the stale snapshot
        // authorProfile.books already has the correct filtered list from the query above
      }
    }

    try {
      authorProfile.donationRegistrations = await prisma.donationRegistration.findMany({
        where: {
          authorId: authorProfile.id,
          isArchived: false,
          announcement: { isArchived: false }
        },
        include: {
          announcement: { include: { library: true } },
          books: { include: { book: true } }
        }
      });
    } catch (e) {
      authorProfile.donationRegistrations = [];
    }

    let authorOrders = [];
    if (authorProfile.books.length > 0) {
      const bookIds = authorProfile.books.map(b => b.id);
      const orderItems = await prisma.orderItem.findMany({
        where: { bookId: { in: bookIds } },
        include: { order: true, book: true },
        orderBy: { createdAt: 'desc' }
      });
      authorOrders = orderItems.map(item => ({
        id: item.id,
        orderId: item.order.id,
        isBulk: item.order.isBulk || false,
        orderStatus: item.order.status,
        customerName: item.order.customerName,
        customerPhone: item.order.customerPhone,
        customerEmail: item.order.customerEmail,
        address: item.order.address,
        bookTitle: item.book.title,
        quantity: item.quantity,
        amount: (item.book.mrp * item.quantity),
        status: item.status,
        trackingNumber: item.trackingNumber,
        paymentScreenshot: item.order.paymentScreenshot,
        transactionId: item.order.transactionId,
        paymentVerified: item.order.status === 'Completed',
        paymentFailed: item.order.status === 'Payment Not Received',
        createdAt: item.createdAt,
        acceptedAt: item.acceptedAt,
        dispatchedAt: item.dispatchedAt,
        deliveredAt: item.deliveredAt,
        expectedDeliveryDate: item.expectedDeliveryDate,
        autoDelivered: item.autoDelivered,
        date: item.createdAt.toISOString().split('T')[0],
        feedbackRating: item.feedbackRating,
        feedbackCondition: item.feedbackCondition,
        feedbackPackaging: item.feedbackPackaging,
        feedbackAsExpected: item.feedbackAsExpected,
        feedbackBuyAgain: item.feedbackBuyAgain,
        feedbackComments: item.feedbackComments,
        subtotal: item.order.subtotal,
        bundleDiscount: item.order.bundleDiscount,
        deliveryCharges: item.order.deliveryCharges,
        orderAmount: item.order.amount
      }));
    }

    let dynamicFields = [];
    try {
      const p = require('path').join(__dirname, 'settings.json');
      if (require('fs').existsSync(p)) {
        const settings = JSON.parse(require('fs').readFileSync(p));
        dynamicFields = settings.authorDynamicFields || [];
      }
    } catch (e) { }

    const eventInvites = await prisma.eventAuthor.findMany({
      where: { authorId: authorProfile.id },
      include: { event: true }
    });
    if (eventInvites) {
      eventInvites.forEach(ei => {
        if (ei.event) {
          if (isEventPastHelper(ei.event) && ei.event.status !== 'Legacy Archive') {
            ei.event.status = 'Past';
          } else if (ei.event.status === 'Upcoming' && isEventLiveToday(ei.event)) {
            ei.event.status = 'Live';
          }
        }
      });
    }
    const listedBooks = await prisma.eventBook.findMany({
      where: { authorId: authorProfile.id },
      include: { book: true, event: true }
    });
    const posOrders = await prisma.posOrder.findMany({
      where: { authorId: authorProfile.id },
      include: {
        items: { include: { book: true } },
        event: true
      }
    });
    const notifications = await prisma.notification.findMany({
      where: { OR: [{ target: 'ALL' }, { target: 'SILENT_ALL' }, { target: authorProfile.name }, { target: `@${authorProfile.name}` }] },
      orderBy: { createdAt: 'desc' }
    });
    let activeDonations = [];
    try {
      activeDonations = await prisma.donationAnnouncement.findMany({
        where: { visibility: 'Published', isArchived: false },
        include: { library: true }
      });
    } catch (e) { }

    try {
      // ⚠️ This calculation MUST stay in sync with the admin Authors table logic in GET /api/admin/authors
      const allSystemEvents = await prisma.event.findMany({
        where: { isArchived: false },
        select: { id: true, date: true, status: true, category: true }
      });
      const joinDate = authorProfile.groupJoiningDate ? new Date(authorProfile.groupJoiningDate) : new Date(authorProfile.createdAt);
      joinDate.setHours(0, 0, 0, 0);

      const parseEvDate = (dStr) => {
        if (!dStr) return new Date(0);
        try {
          const s = typeof dStr === 'string' ? dStr : String(dStr);
          const dt = new Date(s.replace(/-/g, ' '));
          return isNaN(dt.getTime()) ? new Date(0) : dt;
        } catch (e) { return new Date(0); }
      };

      // Split eligible: Fairs = category 'Book Fair', Events = everything else
      let eligibleEventsCount = 0;
      let eligibleFairsCount = 0;
      allSystemEvents.forEach(e => {
        const eTime = parseEvDate(e.date || e.startDate).getTime();
        if (eTime >= joinDate.getTime()) {
          if (e.category === 'Book Fair') eligibleFairsCount++;
          else eligibleEventsCount++;
        }
      });

      // Split participated: Fairs = category 'Book Fair', Events = everything else
      const VALID_STATUSES = ['Registered', 'Approved', 'Pending Approval'];
      let participatedEventsCount = 0;
      let participatedFairsCount = 0;
      if (eventInvites) {
        eventInvites.forEach(ei => {
          if (VALID_STATUSES.includes(ei.optInStatus)) {
            if (ei.event && ei.event.category === 'Book Fair') participatedFairsCount++;
            else participatedEventsCount++;
          }
        });
      }
      if (authorProfile.eventRegistrations) {
        const inviteEventIds = new Set(eventInvites.map(ei => ei.eventId));
        authorProfile.eventRegistrations.forEach(er => {
          if (er.activityId && inviteEventIds.has(er.activityId)) return;
          if (VALID_STATUSES.includes(er.status)) participatedEventsCount++;
        });
      }

      // Expose all fields — matching exact field names used by admin Authors table
      authorProfile.aggEligibleEvents = eligibleEventsCount + eligibleFairsCount;
      authorProfile.aggParticipatedEvents = participatedEventsCount + participatedFairsCount;
      authorProfile.aggEligibleEventsMeet = eligibleEventsCount;
      authorProfile.aggParticipatedEventsMeet = participatedEventsCount;
      authorProfile.aggEligibleFairs = eligibleFairsCount;
      authorProfile.aggParticipatedFairs = participatedFairsCount;

      const authorEd = typeof authorProfile.extraData === 'string' ? (() => { try { return JSON.parse(authorProfile.extraData || '{}'); } catch(e) { return {}; } })() : (authorProfile.extraData || {});
      let orgCount = 0;
      if (typeof authorEd.eventsOrganisedCount === 'number') {
        orgCount = authorEd.eventsOrganisedCount;
      } else if (typeof authorEd.organizedEventsCount === 'number') {
        orgCount = authorEd.organizedEventsCount;
      } else if (typeof authorEd.organizedEvents === 'number') {
        orgCount = authorEd.organizedEvents;
      } else {
        const reqCount = await prisma.authorEventRequest.count({ where: { email: { equals: authorProfile.email, mode: 'insensitive' } } }).catch(() => 0);
        orgCount = reqCount;
      }
      authorProfile.eventsOrganisedCount = orgCount;
    } catch (e) {
      console.error('Error calculating participation:', e);
    }

    let totalWebAndBulkSales = 0;
    let totalWebSales = 0;
    let totalBulkSales = 0;
    if (authorOrders.length > 0) {
      const completed = authorOrders.filter(o => o.status === 'Completed' || o.status === 'Delivered' || o.orderStatus === 'Completed' || o.orderStatus === 'Delivered');
      totalWebAndBulkSales = completed.reduce((sum, o) => sum + (o.amount || 0), 0);
      totalWebSales = completed.filter(o => !o.isBulk).reduce((sum, o) => sum + (o.amount || 0), 0);
      totalBulkSales = completed.filter(o => o.isBulk).reduce((sum, o) => sum + (o.amount || 0), 0);
    }

    const invitedEventIds = eventInvites ? eventInvites.map(ei => ei.eventId) : [];
    const availableEvents = await prisma.event.findMany({
      where: {
        id: { notIn: invitedEventIds },
        status: { in: ['Upcoming', 'Upcoming/Live'] }
      },
      orderBy: { createdAt: 'desc' }
    });

    let authorScatterData = [];
    try {
      const allAuthorsDB = await prisma.author.findMany({ select: { id: true, name: true, createdAt: true, groupJoiningDate: true }, where: { status: 'Approved' } });
      const allEventsDB = await prisma.event.findMany({ where: { broadcastStatus: { not: 'Draft' } }, select: { id: true, date: true } });
      const allRegistrationsDB = await prisma.eventAuthor.findMany({ where: { optInStatus: { in: ['Registered', 'Approved', 'Pending Approval'] } }, select: { authorId: true, eventId: true } });

      let allManualDB = [];
      try {
        allManualDB = await prisma.eventRegistration.findMany({ where: { status: { in: ['Registered', 'Approved', 'Pending Approval'] } }, select: { authorId: true, activityId: true } });
      } catch (e) { }

      const regMap = {};
      allRegistrationsDB.forEach(r => {
        if (!regMap[r.authorId]) regMap[r.authorId] = new Set();
        regMap[r.authorId].add(r.eventId);
      });
      allManualDB.forEach(r => {
        if (!regMap[r.authorId]) regMap[r.authorId] = new Set();
        if (r.activityId) regMap[r.authorId].add(r.activityId);
      });

      const adminStats = getCache('admin:dashboard-stats');
      const salesMap = {};
      if (adminStats && adminStats.salesByAuthor) {
        adminStats.salesByAuthor.forEach(a => salesMap[a.name] = a.units);
      }

      const parseEvDate = (dStr) => {
        if (!dStr) return new Date(0);
        try {
          const s = typeof dStr === 'string' ? dStr : String(dStr);
          const dt = new Date(s.replace(/-/g, ' '));
          return isNaN(dt.getTime()) ? new Date(0) : dt;
        } catch (e) { return new Date(0); }
      };

      const parsedEvents = allEventsDB.map(e => ({ id: e.id, time: parseEvDate(e.date).getTime() }));

      allAuthorsDB.forEach(a => {
        const joinDate = a.groupJoiningDate ? new Date(a.groupJoiningDate) : new Date(a.createdAt);
        joinDate.setHours(0, 0, 0, 0);
        const joinTime = joinDate.getTime();

        let eligible = 0;
        parsedEvents.forEach(e => { if (e.time >= joinTime) eligible++; });

        const participated = regMap[a.id] ? regMap[a.id].size : 0;

        if (eligible > 0) {
          authorScatterData.push({
            id: a.id,
            name: a.name,
            percentage: Math.round((participated / eligible) * 100),
            booksSold: salesMap[a.name] || 0
          });
        }
      });
    } catch (err) {
      console.error('Failed to compute scatter data', err);
    }

    const result = { authorProfile, authorOrders, dynamicFields, eventInvites, listedBooks, posOrders, notifications, activeDonations, totalWebAndBulkSales, totalWebSales, totalBulkSales, availableEvents, authorScatterData };
    setCache(cacheKey, result, 20 * 1000); // 20s cache for dashboard
    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch dashboard data' });
  }
});

// Update Book Inventory (Stock)
router.put('/api/author/inventory/:id', verifyToken, async (req, res) => {
  try {
    const bookId = parseInt(req.params.id);
    const { stock } = req.body;

    // Ensure book belongs to author
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(403).json({ error: 'Not an author' });

    const updated = await prisma.book.update({
      where: { id: bookId, authorId: author.id },
      data: { stock: parseInt(stock) }
    });
    invalidateCache(`author:dashboard:${req.user.email}`);
    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update stock' });
  }
});

// Author: Update own bio / profile info
router.put('/api/author/profile/bio', verifyToken, upload.single('photo'), async (req, res) => {
  try {
    const { bio, phone, whatsapp, name, penName, city, state, instagram, facebook, address, aadharNumber, qualification, institution, subject, age, experience, skills, hobbies, whyJoining, district, pincode, dob } = req.body;
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(403).json({ error: 'Not an author' });

    const updateData = {
      ...(bio !== undefined && { bio }),
      ...(phone !== undefined && { phone }),
      // whatsapp field removed
      ...(name !== undefined && { name }),
      ...(penName !== undefined && { penName }),
      ...(city !== undefined && { city }),
      ...(state !== undefined && { state }),
      ...(instagram !== undefined && { instagram }),
      ...(facebook !== undefined && { facebook }),
      ...(address !== undefined && { address }),
      ...(aadharNumber !== undefined && { aadharNumber }),
      ...(qualification !== undefined && { qualification }),
      ...(institution !== undefined && { institution }),
      ...(subject !== undefined && { subject }),
      ...(age !== undefined && { age }),
      ...(experience !== undefined && { experience }),
      ...(skills !== undefined && { skills }),
      ...(hobbies !== undefined && { hobbies }),
      ...(whyJoining !== undefined && { whyJoining }),
      ...(district !== undefined && { district }),
      ...(pincode !== undefined && { pincode }),
      ...(dob !== undefined && { dob }),
      ...(skills !== undefined && { skillsJson: (() => { try { return JSON.parse(skills) } catch (e) { return [] } })() }),
      ...(hobbies !== undefined && { hobbiesJson: (() => { try { return JSON.parse(hobbies) } catch (e) { return [] } })() }),
      rejectionReason: null // Clear previous rejection if any
    };

    let currentExtraData = author.extraData || {};
    if (typeof currentExtraData === 'string') {
      try { currentExtraData = JSON.parse(currentExtraData); } catch (e) { currentExtraData = {}; }
    }
    let editedFields = currentExtraData.editedProfileFields || [];
    let originalData = currentExtraData.originalProfileData || {};

    for (const key of Object.keys(updateData)) {
      if (key === 'rejectionReason') continue;
      if (updateData[key] !== author[key] && !editedFields.includes(key)) {
        editedFields.push(key);
        if (!(key in originalData)) {
          originalData[key] = author[key];
        }
      }
    }

    if (req.file) {
      updateData.photoUrl = `/uploads/${req.file.filename}`;
      if (!editedFields.includes('photoUrl')) {
        editedFields.push('photoUrl');
        if (!('photoUrl' in originalData)) originalData['photoUrl'] = author.photoUrl;
      }
    }

    if (editedFields.length > 0) {
      currentExtraData.hasPendingEdits = true;
      currentExtraData.editedProfileFields = editedFields;
      currentExtraData.originalProfileData = originalData;
      updateData.extraData = currentExtraData;
      updateData.status = 'Edited'; // FIX: actually mark them as Edited so they appear in Admin Portal
    }

    // Also update User record name and address if they changed
    if (name !== undefined || address !== undefined || phone !== undefined) {
      await prisma.user.update({
        where: { email: req.user.email },
        data: {
          ...(name !== undefined && { name }),
          ...(address !== undefined && { address }),
          ...(phone !== undefined && { phone })
        }
      });
    }

    const updated = await prisma.author.update({
      where: { id: author.id },
      data: updateData
    });
    invalidateCache(`author:dashboard:${req.user.email}`);
    invalidateCache(`authorData_${req.user.email}`);
    invalidateCache('adminAuthors');

    if (editedFields.length > 0) {
      const fieldsList = editedFields
        .map(f => f.replace(/([A-Z])/g, ' $1').replace(/^./, str => str.toUpperCase()))
        .join(', ');
      notifyAdminsEmail(
        `Author Profile Edits Pending Review: ${updated.name || author.name}`,
        "Profile Edits Submitted",
        `<p>Author <strong>${updated.name || author.name}</strong> (${author.email}) has updated their profile details.</p>
         <p><strong>Updated Fields:</strong> ${fieldsList}</p>
         <p>The profile is now marked as <strong>Edited</strong> and requires admin review.</p>
         <p>Please log in to the admin portal to review and approve the changes.</p>`
      );
    }

    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

router.get('/api/debug-stuck-authors', async (req, res) => {
  const all = await prisma.author.findMany({
    select: { name: true, status: true, extraData: true }
  });
  const stuck = all.filter(a => {
    try {
      const ed = typeof a.extraData === 'string' ? JSON.parse(a.extraData) : (a.extraData || {});
      return ed.hasPendingEdits === true || a.status === 'Edited';
    } catch (e) { return false; }
  });
  res.json({ count: stuck.length, authors: stuck.map(a => ({ name: a.name, status: a.status })) });
});

// Author: Update book details (reapply)
router.put('/api/author/books/:id', verifyToken, async (req, res) => {
  try {
    const bookId = parseInt(req.params.id);
    const { title, subtitle, genre, subGenre, mrp, stock, synopsis, pages, language, isbn, publisher, publicationDate, edition, format, printFormat, purpose } = req.body;
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(403).json({ error: 'Not an author' });

    const book = await prisma.book.findUnique({ where: { id: bookId } });
    if (!book || book.authorId !== author.id) return res.status(403).json({ error: 'Not authorized' });


    let isOverpriced = false;
    if (pages && printFormat && mrp) {
      const rate = printFormat === 'Black & White' ? 1 : 3;
      const fairPrice = (parseInt(pages) * rate) + 100;
      isOverpriced = parseFloat(mrp) > fairPrice;
    }

    const updated = await prisma.book.update({
      where: { id: bookId },
      data: {
        ...(mrp !== undefined && pages !== undefined && printFormat !== undefined && { overpriced: isOverpriced }),
        ...(title !== undefined && { title }),
        ...(subtitle !== undefined && { subtitle: subtitle || null }),
        ...(genre !== undefined && { genre }),
        ...(subGenre !== undefined && { subGenre: subGenre || null }),
        ...(mrp !== undefined && { mrp: parseFloat(mrp) }),
        ...(stock !== undefined && { stock: parseInt(stock) }),
        ...(synopsis !== undefined && { synopsis }),
        ...(pages !== undefined && { pages: parseInt(pages) || null }),
        ...(language !== undefined && { language: language || null }),
        ...(isbn !== undefined && { isbn: isbn || null }),
        ...(publisher !== undefined && { publisher: publisher || null }),
        ...(publicationDate !== undefined && { publicationDate: publicationDate || null }),
        ...(edition !== undefined && { edition: edition || null }),
        ...(format !== undefined && { format: format || null }),
        ...(printFormat !== undefined && { printFormat }),
        status: 'Pending', // Setting back to pending for re-evaluation
        rejectionReason: null
      }
    });
    deleteCatalogueCache();
    invalidateAuthorAndAdminCaches(req.user.email, true);

    notifyAdminsEmail(
      `Book Edits Pending Review: ${updated.title} (${author.name})`,
      "Book Edits Submitted",
      `<p>Author <strong>${author.name}</strong> (${author.email}) has updated book details for <strong>${updated.title}</strong>.</p>
       <p>The book is now marked as <strong>Pending</strong> and requires admin review.</p>
       <p>Please log in to the admin dashboard to review and approve the changes.</p>`
    );

    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update book' });
  }
});

// Author: Update book cover image
router.put('/api/author/books/:id/cover', verifyToken, upload.single('cover'), async (req, res) => {
  try {
    const bookId = parseInt(req.params.id);
    if (!req.file) return res.status(400).json({ error: 'No cover image uploaded' });

    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(403).json({ error: 'Not an author' });

    const book = await prisma.book.findUnique({ where: { id: bookId } });
    if (!book || book.authorId !== author.id) return res.status(403).json({ error: 'Not authorized' });

    let coverUrl = `/uploads/${req.file.filename}`;
    try {
      const sharp = require('sharp');
      const buffer = await sharp(req.file.path).resize(600, 900, { fit: 'cover' }).webp({ quality: 80 }).toBuffer();
      coverUrl = `data:image/webp;base64,${buffer.toString('base64')}`;
      require('fs').unlinkSync(req.file.path);
    } catch (e) {
      console.error('Sharp error:', e);
    }

    const updated = await prisma.book.update({
      where: { id: bookId },
      data: {
        coverUrl
      }
    });
    deleteCatalogueCache();
    invalidateAuthorAndAdminCaches(req.user.email, true);

    if (book.status !== 'Pending') {
      notifyAdminsEmail(
        `Book Cover Updated: ${book.title} (${author.name})`,
        "Book Cover Updated",
        `<p>Author <strong>${author.name}</strong> (${author.email}) has updated the front cover image for <strong>${book.title}</strong>.</p>
         <p>Please review the updated cover in the admin dashboard.</p>`
      );
    }

    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update cover' });
  }
});

// Admin: Update book cover image
router.put('/api/admin/books/:id/cover', verifyToken, isAdmin, upload.single('cover'), async (req, res) => {
  try {
    const bookId = parseInt(req.params.id);
    if (!req.file) return res.status(400).json({ error: 'No cover image uploaded' });

    const book = await prisma.book.findUnique({ where: { id: bookId } });
    if (!book) return res.status(404).json({ error: 'Book not found' });

    let coverUrl = `/uploads/${req.file.filename}`;
    try {
      const sharp = require('sharp');
      const buffer = await sharp(req.file.path).resize(600, 900, { fit: 'cover' }).webp({ quality: 80 }).toBuffer();
      coverUrl = `data:image/webp;base64,${buffer.toString('base64')}`;
      require('fs').unlinkSync(req.file.path);
    } catch (e) {
      console.error('Sharp error:', e);
    }

    const updated = await prisma.book.update({
      where: { id: bookId },
      data: { coverUrl }
    });

    deleteCatalogueCache();
    invalidateCache('adminAuthors');
    invalidateCache('admin:dashboard-stats');
    if (book.authorId) {
      const author = await prisma.author.findUnique({ where: { id: book.authorId } });
      if (author) invalidateCache(`author:dashboard:${author.email}`);
    }

    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update cover by admin' });
  }
});

// Add New Book by Existing Author
// --------------------------------------------------------
// Admin: Get all pending books (awaiting approval)
router.get('/api/admin/pending-books', verifyToken, isAdmin, async (req, res) => {
  try {
    const pendingBooks = await prisma.book.findMany({
      where: { status: 'Pending' },
      include: { author: true, reviews: { select: { rating: true } } }
    });
    res.json(pendingBooks);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch pending books' });
  }
});

// Note: The primary /api/admin/books/:id/approve route is defined above at line ~1970.
router.post('/api/author/books', verifyToken, upload.fields([{ name: 'cover', maxCount: 1 }, { name: 'backCover', maxCount: 1 }]), async (req, res) => {
  try {
    const { title, subtitle, genre, subGenre, synopsis, pages, mrp, stock, overpriced, isOverpriced, language, isbn, publisher, publicationDate, edition, format, printFormat, purpose } = req.body;

    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(403).json({ error: 'Not an author' });

    let coverUrl = req.files && req.files['cover'] ? `/uploads/${req.files['cover'][0].filename}` : null;
    let backCoverUrl = req.files && req.files['backCover'] ? `/uploads/${req.files['backCover'][0].filename}` : null;

    const processImage = async (fileObj) => {
      try {
        const sharp = require('sharp');
        const buffer = await sharp(fileObj.path).resize(600, 900, { fit: 'cover' }).webp({ quality: 80 }).toBuffer();
        require('fs').unlinkSync(fileObj.path);
        return `data:image/webp;base64,${buffer.toString('base64')}`;
      } catch (e) {
        console.error('Sharp error:', e);
        return `/uploads/${fileObj.filename}`;
      }
    };

    if (req.files && req.files['cover']) {
      coverUrl = await processImage(req.files['cover'][0]);
    }
    if (req.files && req.files['backCover']) {
      backCoverUrl = await processImage(req.files['backCover'][0]);
    }

    const newBook = await prisma.book.create({
      data: {
        title,
        subtitle: subtitle || null,
        genre,
        subGenre: subGenre || null,
        synopsis,
        pages: parseInt(pages) || null,
        mrp: parseFloat(mrp),
        stock: parseInt(stock) || 0,
        overpriced: overpriced === 'true' || isOverpriced === 'true',
        language: language || null,
        isbn: isbn || null,
        publisher: publisher || null,
        publicationDate: publicationDate || null,
        edition: edition || null,
        format: format || null,
        printFormat: printFormat,
        purpose: purpose || null,
        coverUrl,
        backCoverUrl,
        authorId: author.id,
        status: 'Pending'
      }
    });

    await prisma.author.update({
      where: { id: author.id },
      data: { status: 'Added New Book' }
    });

    try {
      const adminHtml = emailWrap(
        "New Book Added for Approval",
        `<p>Author <strong>${author.name || author.email}</strong> has added a new book: <strong>${title}</strong>.</p>
         <p>Please log in to the admin panel to review and approve the book.</p>`
      );
      await sendNotificationEmail(getAdminEmails(), "New Book Pending Approval", adminHtml);
    } catch (emailErr) {
      console.error("Failed to send admin notification for new book:", emailErr);
    }

    res.status(201).json(newBook);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to add book' });
  }
});

// Get Activities
router.get('/api/activities', async (req, res) => {
  try {
    const activities = await prisma.activity.findMany({
      orderBy: { createdAt: 'desc' }
    });
    res.json(activities);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch activities' });
  }
});

// Pay Late Delivery Fine
router.post('/api/author/fine/pay', verifyToken, upload.single('paymentScreenshot'), async (req, res) => {
  try {
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(403).json({ error: 'Not an author' });

    let extraData = typeof author.extraData === 'string' ? JSON.parse(author.extraData || '{}') : (author.extraData || {});
    extraData = {
      ...extraData,
      fineStatus: 'Pending Verification',
      finePaymentScreenshot: req.file ? `/uploads/${req.file.filename}` : null,
      finePaymentDate: new Date().toISOString(),
      finePaymentReason: req.body.reason || ''
    };

    const updatedAuthor = await prisma.author.update({
      where: { id: author.id },
      data: { extraData }
    });

    await prisma.notification.create({
      data: {
        message: `${author.name} has submitted payment for their late delivery fine.`,
        target: 'ADMIN'
      }
    });

    invalidateCache(`authorData_${author.email}`);
    invalidateCache('adminAuthors');
    res.json(updatedAuthor);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to pay fine' });
  }
});

// Admin: Approve Fine Payment
router.post('/api/admin/authors/:id/approve-fine', verifyToken, isAdmin, async (req, res) => {
  try {
    const author = await prisma.author.findUnique({ where: { id: parseInt(req.params.id) } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    let extraData = typeof author.extraData === 'string' ? JSON.parse(author.extraData || '{}') : (author.extraData || {});

    // Add to history
    if (!extraData.fineHistory) extraData.fineHistory = [];
    extraData.fineHistory.push({
      amount: extraData.lateFines || 0,
      chargedAt: extraData.fineDate || null,
      paidAt: extraData.finePaymentDate || null,
      approvedAt: new Date().toISOString()
    });

    extraData.lateFines = 0;
    extraData.fineDate = null;
    extraData.lateNotificationDate = null;
    extraData.fineStatus = null;
    extraData.finePaymentScreenshot = null;
    extraData.finePaymentDate = null;
    extraData.lastFinePaidAt = new Date().toISOString();

    const updatedAuthor = await prisma.author.update({
      where: { id: author.id },
      data: { extraData }
    });

    await prisma.notification.create({
      data: {
        message: 'Your late delivery fine payment has been approved. Your account has been reactivated.',
        target: author.email
      }
    });

    invalidateCache(`authorData_${author.email}`);
    invalidateCache('adminAuthors');
    res.json(updatedAuthor);
  } catch (err) {
    res.status(500).json({ error: 'Failed to approve fine' });
  }
});

// Admin: Reject Fine Payment
router.post('/api/admin/authors/:id/reject-fine', verifyToken, isAdmin, async (req, res) => {
  try {
    const author = await prisma.author.findUnique({ where: { id: parseInt(req.params.id) } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    let extraData = typeof author.extraData === 'string' ? JSON.parse(author.extraData || '{}') : (author.extraData || {});
    extraData.fineStatus = null;
    extraData.finePaymentScreenshot = null;

    const updatedAuthor = await prisma.author.update({
      where: { id: author.id },
      data: { extraData }
    });

    invalidateCache(`authorData_${author.email}`);
    invalidateCache('adminAuthors');
    res.json(updatedAuthor);
  } catch (err) {
    res.status(500).json({ error: 'Failed to reject fine' });
  }
});


// Register for Activity
router.post('/api/author/activities/register', verifyToken, upload.single('paymentScreenshot'), async (req, res) => {
  try {
    const { activityId, booksIds, amount } = req.body;
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(403).json({ error: 'Not an author' });

    const paymentScreenshot = req.file ? `/uploads/${req.file.filename}` : null;

    const registration = await prisma.eventRegistration.create({
      data: {
        authorId: author.id,
        activityId: parseInt(activityId),
        booksIds,
        amount: parseFloat(amount),
        paymentScreenshot
      }
    });
    res.status(201).json(registration);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Registration failed' });
  }
});

// 6. Checkout - Create Order

router.put('/api/orders/:id/cancel', verifyToken, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const order = await prisma.order.findUnique({ where: { id }, include: { items: { include: { book: { include: { author: true, reviews: { select: { rating: true } } } } } } } });
    if (!order) return res.status(404).json({ error: 'Not found' });
    if (order.customerEmail !== req.user.email) return res.status(403).json({ error: 'Forbidden' });

    // Only allow cancel if not dispatched or delivered
    const cannotCancel = order.items.some(i => {
      const s = (i.status || '').trim().toLowerCase();
      return ['dispatched', 'shipped', 'completed', 'delivered'].includes(s);
    });
    if (cannotCancel) return res.status(400).json({ error: 'Cannot cancel order once it has been dispatched or delivered.' });

    if (order.status === 'Cancelled') {
      return res.json({ message: 'Order is already cancelled' });
    }

    await prisma.order.update({ where: { id }, data: { status: 'Cancelled' } });
    await prisma.orderItem.updateMany({ where: { orderId: id, status: { notIn: ['Rejected', 'Cancelled'] } }, data: { status: 'Cancelled' } });

    for (const item of order.items) {
      // Don't refund stock if it was already Dispatched/Completed, OR if it was already Rejected/Cancelled (stock already refunded then)
      if (item.status !== 'Dispatched' && item.status !== 'Completed' && item.status !== 'Rejected' && item.status !== 'Cancelled') {
        await prisma.book.update({
          where: { id: item.bookId },
          data: { stock: { increment: item.quantity } }
        });
      }
      if (item.book && item.book.author && item.book.author.email) {
        await sendNotificationEmail(item.book.author.email, 'Order Cancelled by Customer', `The order #PAA-${id.toString().padStart(4, '0')} for your book "${item.book.title}" was cancelled by the customer.`);
        invalidateCache(`author:dashboard:${item.book.author.email}`);
      }
    }

    // Send email
    await sendNotificationEmail(req.user.email, 'Order Cancelled', `Your order #PAA-${id.toString().padStart(4, '0')} has been cancelled successfully.`);
    invalidateCache('admin:dashboard-stats');

    res.json({ message: 'Order cancelled' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to cancel order' });
  }
});

// Bulk Order Creation
router.post('/api/orders/bulk', optionalVerifyToken, async (req, res) => {
  try {
    const { customerName, customerEmail, customerPhone, address, amount, items } = req.body;
    const rawItems = Array.isArray(items) ? items : JSON.parse(items);

    // 1. Aggregate and Validate quantities > 0
    const aggregatedItems = {};
    for (const item of rawItems) {
      const qty = parseInt(item.quantity);
      if (isNaN(qty) || qty <= 0) {
        return res.status(400).json({ error: 'Invalid quantity provided' });
      }
      const bId = parseInt(item.bookId);
      aggregatedItems[bId] = (aggregatedItems[bId] || 0) + qty;
    }

    const parsedItems = Object.keys(aggregatedItems).map(id => ({ bookId: parseInt(id), quantity: aggregatedItems[id] }));

    const emailToUse = req.user ? req.user.email : (customerEmail || 'guest@example.com');

    let customer = await prisma.customer.findUnique({ where: { email: emailToUse } });
    if (!customer) {
      customer = await prisma.customer.create({
        data: { name: customerName || 'Guest', email: emailToUse, phone: customerPhone || null }
      });
    }

    const order = await prisma.order.create({
      data: {
        customerId: customer.id,
        customerName,
        customerEmail: emailToUse,
        customerPhone,
        address,
        amount: parseFloat(amount || 0), // Bulk orders get negotiated later, so this is just a requested baseline
        status: "Bulk Request Pending",
        isBulk: true,
        items: {
          create: parsedItems.map(item => ({
            bookId: item.bookId,
            quantity: item.quantity
          }))
        }
      },
      include: { items: { include: { book: true } } }
    });

    // Notify Admin
    if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
      const { getAdminEmails } = require('../utils/email');
      if (typeof getAdminEmails === 'function') {
        const adminContent = `
          <p>A new Bulk Order Request (#${order.id}) has been submitted.</p>
          <p><strong>Customer:</strong> ${customerName}</p>
          <p><strong>Email:</strong> ${emailToUse}</p>
          <p><strong>Phone:</strong> ${customerPhone || 'N/A'}</p>
          <p><strong>Amount Baseline:</strong> ₹${parseFloat(amount || 0)}</p>
          <p>Please log in to the admin dashboard to review and negotiate the order.</p>
        `;
        sendNotificationEmail(getAdminEmails(), `Bulk Order Request #${order.id} Pending Approval`, emailWrap("New Bulk Order Request", adminContent));
      }
    }

    // Mock Email to User
    console.log(`[EMAIL MOCK] To: ${emailToUse}. Your bulk order request has been submitted and is pending admin approval.`);

    res.json(order);
  } catch (err) {
    console.error("Bulk Order Error:", err);
    res.status(500).json({ error: 'Failed to place bulk order' });
  }
});

// Admin Approve Bulk Order
router.post('/api/admin/orders/:id/approve-bulk', verifyToken, isAdmin, async (req, res) => {
  try {
    const order = await prisma.order.update({
      where: { id: parseInt(req.params.id) },
      data: { status: "Approved - Pending Payment" },
      include: { customer: true }
    });

    // Mock Email to User
    console.log(`[EMAIL MOCK] To: ${order.customer.email}. Your bulk order #${order.id} has been approved. Please proceed with payment negotiations.`);

    invalidateCache('admin:dashboard-stats');
    res.json({ success: true, order });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to approve bulk order' });
  }
});

router.post('/api/orders', optionalVerifyToken, upload.single('paymentScreenshot'), async (req, res) => {
  try {
    const { customerName, customerEmail, customerPhone, address, amount, items, transactionId } = req.body;
    const rawItems = Array.isArray(items) ? items : JSON.parse(items);
    const paymentScreenshot = req.file ? `/uploads/${req.file.filename}` : null;

    // 1. Aggregate and Validate quantities > 0
    const aggregatedItems = {};
    for (const item of rawItems) {
      const qty = parseInt(item.quantity);
      if (isNaN(qty) || qty <= 0) {
        return res.status(400).json({ error: 'Invalid quantity provided' });
      }
      const bId = parseInt(item.bookId);
      aggregatedItems[bId] = (aggregatedItems[bId] || 0) + qty;
    }

    const parsedItems = Object.keys(aggregatedItems).map(id => ({ bookId: parseInt(id), quantity: aggregatedItems[id] }));

    // 2. Validate stock AND recalculate exact subtotal from DB to prevent financial spoofing
    let calculatedSubtotal = 0;
    for (const item of parsedItems) {
      const book = await prisma.book.findUnique({ where: { id: item.bookId } });
      if (!book) return res.status(404).json({ error: `Book ID ${item.bookId} not found` });
      if (book.stock < item.quantity) {
        return res.status(400).json({ error: `Insufficient stock for book: ${book.title}. Available: ${book.stock}` });
      }
      calculatedSubtotal += book.mrp * item.quantity;
    }

    const bundleDiscount = parseFloat(req.body.bundleDiscount || 0);
    const deliveryCharges = parseFloat(req.body.deliveryCharges || 0);
    const expectedAmount = calculatedSubtotal - bundleDiscount + deliveryCharges;
    const requestedAmount = parseFloat(amount);

    if (Math.abs(expectedAmount - requestedAmount) > 1) {
      return res.status(400).json({ error: 'Amount mismatch detected. Financial payload may be corrupted.' });
    }

    const emailToUse = req.user ? req.user.email : (customerEmail || 'guest@example.com');

    // Find or create customer
    let customer = await prisma.customer.findUnique({ where: { email: emailToUse } });
    if (!customer) {
      customer = await prisma.customer.create({
        data: {
          name: customerName || 'Guest',
          email: emailToUse,
          phone: customerPhone || null
        }
      });
    } else if (customerName && customer.name === 'Guest') {
      customer = await prisma.customer.update({
        where: { id: customer.id },
        data: { name: customerName, phone: customerPhone || customer.phone }
      });
    }

    // 3. Wrap Order Creation and Stock Deduction in a SINGLE Transaction to prevent zombie orders
    const order = await prisma.$transaction(async (tx) => {
      // Re-verify stock inside the transaction lock
      for (const item of parsedItems) {
        const book = await tx.book.findUnique({ where: { id: item.bookId } });
        if (book.stock < item.quantity) {
          throw new Error(`Insufficient stock for book ID ${item.bookId}`);
        }
      }

      const newOrder = await tx.order.create({
        data: {
          customerId: customer.id,
          customerName,
          customerEmail: emailToUse,
          customerPhone,
          address,
          amount: expectedAmount, // Strictly use our calculated amount
          subtotal: calculatedSubtotal,
          bundleDiscount,
          deliveryCharges,
          paymentScreenshot,
          transactionId: transactionId || null,
          items: {
            create: parsedItems.map(item => ({
              bookId: item.bookId,
              quantity: item.quantity
            }))
          }
        },
        include: { items: { include: { book: { include: { author: true, reviews: { select: { rating: true } } } } } } }
      });

      // Deduct stock safely within transaction
      for (const item of parsedItems) {
        await tx.book.update({
          where: { id: item.bookId },
          data: { stock: { decrement: item.quantity } }
        });
      }

      return newOrder;
    });

    const orderId = `PAA-${String(order.id).padStart(4, '0')}`;
    const orderDate = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });

    // --- Email to CUSTOMER ---
    const itemRowsCustomer = order.items.map(item => `
      <tr>
        <td>${item.book.title}</td>
        <td>${item.book.author?.name || 'Unknown'}</td>
        <td style="text-align:center">${item.quantity}</td>
        <td style="text-align:right">${inr(item.book.mrp * item.quantity)}</td>
      </tr>`).join('');

    await sendNotificationEmail(
      emailToUse,
      `Order Confirmed #${orderId} — Pune Authors' Association`,
      emailWrap(`Order Placed Successfully! 🎉`, `
        <p>Hi <strong>${customerName}</strong>, your order has been received and is now awaiting author approval.</p>
        <table>
          <thead><tr><th>Book</th><th>Author</th><th>Qty</th><th>Amount</th></tr></thead>
          <tbody>${itemRowsCustomer}</tbody>
          <tfoot>
            ${order.bundleDiscount > 0 ? `<tr><td colspan="3" style="font-weight:600;text-align:right">Subtotal</td><td style="font-weight:600;text-align:right">${inr(order.subtotal)}</td></tr>
            <tr><td colspan="3" style="font-weight:600;text-align:right;color:green">Bundle Discount</td><td style="font-weight:600;text-align:right;color:green">-${inr(order.bundleDiscount)}</td></tr>` : ''}
            ${order.deliveryCharges > 0 ? `<tr><td colspan="3" style="font-weight:600;text-align:right">Delivery Charges</td><td style="font-weight:600;text-align:right">+${inr(order.deliveryCharges)}</td></tr>` : ''}
            <tr><td colspan="3" style="font-weight:700;text-align:right">Grand Total</td><td style="font-weight:700;text-align:right">${inr(order.amount)}</td></tr>
          </tfoot>
        </table>
        <table>
          <tr><td><strong>Order ID</strong></td><td>${orderId}</td></tr>
          <tr><td><strong>Date</strong></td><td>${orderDate}</td></tr>
          <tr><td><strong>Delivery Address</strong></td><td>${address}</td></tr>
          ${transactionId ? `<tr><td><strong>Transaction ID</strong></td><td>${transactionId}</td></tr>` : ''}
        </table>
        <p>The author will review your payment and approve the order. You will receive another email once approved.</p>
      `)
    );

    // --- Email to each AUTHOR ---
    const authorEmails = new Set();
    for (const item of order.items) {
      const authorEmail = item.book?.author?.email;
      if (!authorEmail || authorEmails.has(authorEmail)) continue;
      authorEmails.add(authorEmail);

      const authorItems = order.items.filter(i => i.book?.author?.email === authorEmail);
      const itemRowsAuthor = authorItems.map(i => `
        <tr>
          <td>${i.book.title}</td>
          <td style="text-align:center">${i.quantity}</td>
          <td style="text-align:right">${inr(i.book.mrp * i.quantity)}</td>
        </tr>`).join('');
      const authorTotal = authorItems.reduce((s, i) => s + i.book.mrp * i.quantity, 0);

      await sendNotificationEmail(
        authorEmail,
        `New Order #${orderId} for Your Book — Action Required`,
        emailWrap(`📦 New Order Received — Your Action Required`, `
          <p>Hi <strong>${item.book.author.name}</strong>, a new order has been placed for your book(s). Please log in to your dashboard to <strong>Approve or Reject</strong> this order.</p>
          <table>
            <thead><tr><th>Book</th><th>Qty</th><th>Amount</th></tr></thead>
            <tbody>${itemRowsAuthor}</tbody>
            <tfoot>
              ${order.bundleDiscount > 0 ? `<tr><td colspan="2" style="font-weight:600;text-align:right">Subtotal</td><td style="font-weight:600;text-align:right">${inr(order.subtotal)}</td></tr>
              <tr><td colspan="2" style="font-weight:600;text-align:right;color:green">Bundle Discount</td><td style="font-weight:600;text-align:right;color:green">-${inr(order.bundleDiscount)}</td></tr>` : ''}
              ${order.deliveryCharges > 0 ? `<tr><td colspan="2" style="font-weight:600;text-align:right">Delivery Charges</td><td style="font-weight:600;text-align:right">+${inr(order.deliveryCharges)}</td></tr>` : ''}
              <tr><td colspan="2" style="font-weight:700;text-align:right">Grand Total</td><td style="font-weight:700;text-align:right">${inr(order.amount)}</td></tr>
            </tfoot>
          </table>
          <table>
            <tr><td><strong>Order ID</strong></td><td>${orderId}</td></tr>
            <tr><td><strong>Order Date</strong></td><td>${orderDate}</td></tr>
            <tr><td><strong>Customer Name</strong></td><td>${customerName}</td></tr>
            <tr><td><strong>Customer Phone</strong></td><td>${customerPhone || 'Not provided'}</td></tr>
            <tr><td><strong>Delivery Address</strong></td><td>${address}</td></tr>
            ${transactionId ? `<tr><td><strong>Transaction ID</strong></td><td>${transactionId}</td></tr>` : ''}
          </table>
          <p><span class="badge">⚡ Action Needed</span> &nbsp;Log in at <a href="https://puneauthorsassociation.com/dashboard">your dashboard</a> to approve or reject this order.</p>
        `)
      );

      invalidateCache(`author:dashboard:${authorEmail}`);
    }

    invalidateCache('admin:dashboard-stats');
    res.status(201).json(order);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Order failed' });
  }
});

// Author: Approve a pending order item
router.put('/api/order-items/:id/author-approve', verifyToken, async (req, res) => {
  try {
    const orderItemId = parseInt(req.params.id);
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(403).json({ error: 'Not an author' });

    const orderItem = await prisma.orderItem.findUnique({
      where: { id: orderItemId },
      include: { book: { include: { author: true, reviews: { select: { rating: true } } } }, order: true }
    });
    if (!orderItem || orderItem.book.authorId !== author.id) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    // Idempotency: Prevent double approval and double stock deduction
    if (orderItem.status !== 'Pending Verification') {
      return res.status(400).json({ error: 'Order is no longer pending verification.' });
    }

    // Prevent negative inventory
    // (Removed because stock was already deducted at checkout. The author does not need double stock to click accept)

    const updated = await prisma.orderItem.update({
      where: { id: orderItemId },
      data: { status: 'Accepted' },
      include: { book: { include: { author: true, reviews: { select: { rating: true } } } }, order: true }
    });

    // Deduct stock and capture resulting value for low-stock check
    // [PRE-LAUNCH] Halt Deductions
    const bookAfterDeduct = await prisma.book.findUnique({
      where: { id: orderItem.bookId },
      include: { author: true }
    });
    // Fire low-stock alert asynchronously (non-blocking) if stock drops below threshold
    if (bookAfterDeduct.stock < 10) {
      fireStockAlert(bookAfterDeduct.id, bookAfterDeduct.title, bookAfterDeduct.author).catch(() => { });
    }

    const orderId = `PAA-${String(updated.order.id).padStart(4, '0')}`;
    const approvalDate = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
    const totalAmount = parseFloat(updated.book.mrp) * updated.quantity;

    // --- Email to CUSTOMER on approval ---
    if (updated.order?.customerEmail) {
      await sendNotificationEmail(
        updated.order.customerEmail,
        `Order Approved ✅ #${orderId} — ${updated.book.title}`,
        emailWrap(`Your Order Has Been Approved! 🎉`, `
          <p>Hi <strong>${updated.order.customerName}</strong>, great news! The author has approved your order.</p>
          <table>
            <tr><td><strong>Order ID</strong></td><td>${orderId}</td></tr>
            <tr><td><strong>Book</strong></td><td>${updated.book.title}</td></tr>
            <tr><td><strong>Author</strong></td><td>${updated.book.author?.name || author.name}</td></tr>
            <tr><td><strong>Quantity</strong></td><td>${updated.quantity}</td></tr>
            <tr><td><strong>Amount Paid</strong></td><td>${inr(totalAmount)}</td></tr>
            <tr><td><strong>Delivery Address</strong></td><td>${updated.order.address}</td></tr>
            <tr><td><strong>Approved On</strong></td><td>${approvalDate}</td></tr>
            ${updated.order.transactionId ? `<tr><td><strong>Your Transaction ID</strong></td><td>${updated.order.transactionId}</td></tr>` : ''}
          </table>
          <p>Your book will be packed and dispatched soon. The author will share a tracking number once dispatched.</p>
          <p>For queries, contact <strong>${author.name}</strong>${author.whatsapp ? ` on WhatsApp: ${author.whatsapp}` : ''} at ${author.email}.</p>
        `)
      );
    }

    // --- Email to AUTHOR with delivery instructions ---
    await sendNotificationEmail(
      author.email,
      `Order #${orderId} Approved — Pack & Dispatch`,
      emailWrap(`📦 Order Approved — Ready to Pack`, `
        <p>You have approved order <strong>${orderId}</strong>. Please pack the following and dispatch at the earliest.</p>
        <table>
          <tr><td><strong>Order ID</strong></td><td><strong>${orderId}</strong></td></tr>
          <tr><td><strong>Approved On</strong></td><td>${approvalDate}</td></tr>
          <tr><td><strong>Book Title</strong></td><td>${updated.book.title}</td></tr>
          <tr><td><strong>Quantity</strong></td><td>${updated.quantity}</td></tr>
          <tr><td><strong>Amount</strong></td><td>${inr(totalAmount)}</td></tr>
        </table>
        <h3 style="margin:24px 0 8px;font-size:16px;color:#1a1a2e;">📬 Ship To</h3>
        <table>
          <tr><td><strong>Name</strong></td><td>${updated.order.customerName}</td></tr>
          <tr><td><strong>Phone</strong></td><td>${updated.order.customerPhone || 'Not provided'}</td></tr>
          <tr><td><strong>Address</strong></td><td>${updated.order.address}</td></tr>
          ${updated.order.transactionId ? `<tr><td><strong>Transaction ID</strong></td><td>${updated.order.transactionId}</td></tr>` : ''}
        </table>
        <p style="margin-top:20px">Log in to your dashboard and click <strong>"Download Invoice"</strong> to get a printable slip for the delivery box.</p>
      `)
    );

    invalidateCache(`author:dashboard:${req.user.email}`);
    invalidateCache('admin:dashboard-stats');
    res.json({
      ...updated, invoiceData: {
        orderId,
        approvalDate,
        book: { title: updated.book.title, mrp: updated.book.mrp },
        author: { name: author.name, email: author.email, phone: author.phone, whatsapp: author.whatsapp },
        customer: { name: updated.order.customerName, phone: updated.order.customerPhone, email: updated.order.customerEmail, address: updated.order.address },
        quantity: updated.quantity,
        total: totalAmount,
        transactionId: updated.order.transactionId
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to approve order' });
  }
});

// Author: Fetch full invoice data for a specific order item
router.get('/api/order-items/:id/invoice', verifyToken, async (req, res) => {
  try {
    const orderItemId = parseInt(req.params.id);
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(403).json({ error: 'Not an author' });

    const orderItem = await prisma.orderItem.findUnique({
      where: { id: orderItemId },
      include: { book: { include: { author: true, reviews: { select: { rating: true } } } }, order: true }
    });
    if (!orderItem || orderItem.book.authorId !== author.id) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    res.json({
      orderId: `PAA-${String(orderItem.order.id).padStart(4, '0')}`,
      orderItemId: orderItem.id,
      status: orderItem.status,
      createdAt: orderItem.order.createdAt,
      book: { title: orderItem.book.title, mrp: orderItem.book.mrp, genre: orderItem.book.genre, coverUrl: orderItem.book.coverUrl },
      author: { name: author.name, email: author.email, phone: author.phone, whatsapp: author.whatsapp },
      customer: {
        name: orderItem.order.customerName,
        phone: orderItem.order.customerPhone,
        email: orderItem.order.customerEmail,
        address: orderItem.order.address
      },
      quantity: orderItem.quantity,
      total: parseFloat(orderItem.book.mrp) * orderItem.quantity,
      transactionId: orderItem.order.transactionId,
      trackingNumber: orderItem.trackingNumber
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch invoice' });
  }
});

// Author: Reject a pending order item
router.put('/api/order-items/:id/author-reject', verifyToken, async (req, res) => {
  try {
    const orderItemId = parseInt(req.params.id);
    const { reason } = req.body;
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(403).json({ error: 'Not an author' });

    const orderItem = await prisma.orderItem.findUnique({
      where: { id: orderItemId },
      include: { book: true, order: true }
    });
    if (!orderItem || orderItem.book.authorId !== author.id) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    if (orderItem.status !== 'Pending Verification') {
      return res.status(400).json({ error: 'Order is no longer pending verification.' });
    }

    const updated = await prisma.orderItem.update({
      where: { id: orderItemId },
      data: { status: 'Rejected', rejectionReason: reason || 'Rejected by author' },
      include: { book: true, order: true }
    });

    // Restore stock since the order item is rejected
    await prisma.book.update({
      where: { id: orderItem.bookId },
      data: { stock: { increment: orderItem.quantity } }
    });

    if (updated.order?.customerEmail) {
      await sendNotificationEmail(updated.order.customerEmail, 'Order Rejected', `We\'re sorry. Your order for "${updated.book.title}" was rejected. Reason: ${reason || 'No specific reason provided.'}`);
    }

    invalidateCache(`author:dashboard:${req.user.email}`);
    invalidateCache('admin:dashboard-stats');
    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to reject order' });
  }
});

// 7. Operations/Dashboard - Dynamic Sales Report
router.get('/api/admin/sales-report', verifyToken, isAdmin, async (req, res) => {
  try {
    const { startDate, endDate, filterType, selectedMonth, selectedYear } = req.query;
    if (!startDate || !endDate) {
      return res.status(400).json({ error: 'startDate and endDate are required' });
    }

    let start = new Date(startDate);
    let end = new Date(endDate);

    if (filterType === 'lifetime') {
      start = new Date('2000-01-01');
      end = new Date('2099-12-31');
    } else if (filterType === 'select_month' && selectedMonth && selectedYear) {
      start = new Date(parseInt(selectedYear), parseInt(selectedMonth) - 1, 1);
      end = new Date(parseInt(selectedYear), parseInt(selectedMonth), 0);
    }

    end.setHours(23, 59, 59, 999);

    const webOrders = await prisma.order.findMany({
      where: {
        status: { in: ['Completed', 'Delivered', 'Shipped', 'Dispatched'] },
        createdAt: { gte: start, lte: end }
      },
      include: { items: { include: { book: { include: { author: true } } } } }
    });

    const posOrders = await prisma.posOrder.findMany({
      where: {
        paymentStatus: 'CONFIRMED',
        createdAt: { gte: start, lte: end }
      },
      include: { event: true, items: { include: { book: { include: { author: true } } } } }
    });

    let totalRevenue = 0;
    let totalBooksSold = 0;
    let totalOrders = webOrders.length + posOrders.length;

    const chartDataMap = {};
    const channelDataMap = { Web: 0, Events: 0, 'Book Fairs': 0 };
    const tableData = [];

    const kpiSplits = {
      web: { revenue: 0, books: 0, orders: webOrders.length },
      events: { revenue: 0, books: 0, orders: 0 },
      bookFairs: { revenue: 0, books: 0, orders: 0 }
    };

    const processItem = (date, channel, eventName, authorName, title, genre, subGenre, qty, price, orderId, overrideRev = null) => {
      const fullDateStr = date.toISOString().split('T')[0];
      const monthStr = date.toISOString().slice(0, 7);
      const chartDateStr = (filterType === 'ytd' || filterType === 'lifetime') ? monthStr : fullDateStr;

      const rev = overrideRev != null ? overrideRev : (qty * price);

      totalRevenue += rev;
      totalBooksSold += qty;

      if (!chartDataMap[chartDateStr]) chartDataMap[chartDateStr] = { date: chartDateStr, revenue: 0, books: 0 };
      chartDataMap[chartDateStr].revenue += rev;
      chartDataMap[chartDateStr].books += qty;

      tableData.push({
        date: fullDateStr,
        orderId,
        channel,
        event: eventName,
        author: authorName,
        title,
        genre: genre || 'Other',
        subGenre: subGenre || '',
        qty,
        revenue: rev
      });
    };

    webOrders.forEach(o => {
      const activeItems = (o.items || []).filter(i => !['Cancelled', 'Rejected'].includes(i.status));
      if (activeItems.length === 0) return;

      const itemsMrpTotal = activeItems.reduce((s, i) => s + (i.quantity * (i.book?.mrp || 0)), 0);
      const orderTotal = (o.amount != null && o.amount > 0) ? Number(o.amount) : itemsMrpTotal;
      let allocated = 0;

      activeItems.forEach((i, idx) => {
        const baseRev = i.quantity * (i.book?.mrp || 0);
        let rev = baseRev;
        if (orderTotal !== itemsMrpTotal) {
          if (idx === activeItems.length - 1) {
            rev = Math.max(0, Math.round((orderTotal - allocated) * 100) / 100);
          } else if (itemsMrpTotal > 0) {
            rev = Math.round(((baseRev / itemsMrpTotal) * orderTotal) * 100) / 100;
          }
        }
        allocated += rev;

        processItem(
          o.createdAt,
          'Web Orders',
          '-',
          i.book?.author?.name || 'Unknown',
          i.book?.title || 'Unknown Book',
          i.book?.genre,
          i.book?.subGenre,
          i.quantity,
          i.quantity > 0 ? (rev / i.quantity) : (i.book?.mrp || 0),
          `PAA-${String(o.id).padStart(4, '0')}`,
          rev
        );
        channelDataMap.Web += rev;
        kpiSplits.web.revenue += rev;
        kpiSplits.web.books += i.quantity;
      });
    });

    const checkIsBookFair = (evt) => {
      const name = (evt?.name || '').toLowerCase();
      return evt?.eventType === 'Book Fair' || name.includes('book fair') || name.includes('fair') || name.includes('srinagar') || name.includes('dehradun') || name.includes('bengali mela') || name.includes('diwali stall');
    };

    posOrders.forEach(po => {
      const isBookFair = checkIsBookFair(po.event);
      const channelName = isBookFair ? 'Book Fairs' : 'Events';
      const kpiKey = isBookFair ? 'bookFairs' : 'events';
      kpiSplits[kpiKey].orders += 1;

      po.items.forEach(i => {
        processItem(po.createdAt, channelName, po.event?.name || '-', i.book.author?.name || 'Unknown', i.book.title, i.book.genre, i.book.subGenre, i.quantity, i.price, po.event?.name || `POS-${String(po.id).padStart(4, '0')}`);
        const rev = i.quantity * i.price;
        channelDataMap[channelName] += rev;
        kpiSplits[kpiKey].revenue += rev;
        kpiSplits[kpiKey].books += i.quantity;
      });
    });

    const manualEvents = await prisma.event.findMany({
      where: {
        isArchived: false,
        status: { notIn: ['Proposed', 'Rejected', 'Pending Approval'] }
      },
      include: {
        eventAuthors: {
          where: { manualTotalSold: { gt: 0 } },
          include: { author: { include: { books: { where: { isArchived: false } } } } }
        },
        eventBooks: {
          where: { isArchived: false, soldStock: { gt: 0 } },
          include: { book: { include: { author: true } } }
        },
        posOrders: {
          where: { paymentStatus: 'CONFIRMED' },
          select: { totalAmount: true, items: { select: { bookId: true, quantity: true, price: true } } }
        }
      }
    });

    const posEventIds = new Set(posOrders.filter(po => po.eventId).map(po => po.eventId));

    manualEvents.forEach(evt => {
      let evtDate = new Date(evt.date);
      if (isNaN(evtDate.getTime())) {
        evtDate = new Date(evt.createdAt);
      }

      if (evtDate >= start && evtDate <= end) {
        const posBooksForEvent = posOrders.filter(po => po.eventId === evt.id).reduce((sum, po) => sum + po.items.reduce((s, i) => s + i.quantity, 0), 0);

        const isBookFair = checkIsBookFair(evt);
        const channelName = isBookFair ? 'Book Fairs' : 'Events';
        const kpiKey = isBookFair ? 'bookFairs' : 'events';

        if (posBooksForEvent === 0) {
          kpiSplits[kpiKey].orders += 1;
          totalOrders += 1;
        }

        const evtMetrics = computeEventRevenueAndSold(evt, evt.posOrders);
        let totalEvtSold = Math.max(0, evtMetrics.sold - evtMetrics.posSold);
        let totalEvtRev = Math.max(0, evtMetrics.revenue - evtMetrics.posRev);

        if (totalEvtSold > 0 || totalEvtRev > 0) {
          totalRevenue += totalEvtRev;
          totalBooksSold += totalEvtSold;

          const fullDateStr = evtDate.toISOString().split('T')[0];
          const monthStr = evtDate.toISOString().slice(0, 7);
          const chartDateStr = (filterType === 'ytd' || filterType === 'lifetime') ? monthStr : fullDateStr;

          if (!chartDataMap[chartDateStr]) chartDataMap[chartDateStr] = { date: chartDateStr, revenue: 0, books: 0 };
          chartDataMap[chartDateStr].revenue += totalEvtRev;
          chartDataMap[chartDateStr].books += totalEvtSold;

          channelDataMap[channelName] += totalEvtRev;
          kpiSplits[kpiKey].revenue += totalEvtRev;
          kpiSplits[kpiKey].books += totalEvtSold;

          let unaccountedQty = totalEvtSold;
          let unaccountedRev = totalEvtRev;

          if (evt.eventAuthors && evt.eventAuthors.length > 0) {
            evt.eventAuthors.forEach(ea => {
              const qty = ea.manualTotalSold;
              let rev = ea.manualTotalRevenue || 0;
              if (rev === 0 && totalEvtSold > 0) {
                rev = Math.round((qty / totalEvtSold) * totalEvtRev);
              }

              unaccountedQty -= qty;
              unaccountedRev -= rev;

              let title = '-';
              let genre = 'Other';
              let subGenre = '-';
              if (ea.author && ea.author.books && ea.author.books.length > 0) {
                const primaryBook = ea.author.books[0];
                title = ea.author.books.length > 1 ? 'Multiple Books' : primaryBook.title;
                genre = primaryBook.genre || 'Other';
                subGenre = primaryBook.subGenre || '-';
              }

              tableData.push({
                date: fullDateStr,
                orderId: evt.name || `EVENT-${evt.id}`,
                channel: channelName,
                event: evt.name,
                author: ea.author?.name || 'Unknown Author',
                title: title,
                genre: genre,
                subGenre: subGenre,
                qty,
                revenue: rev
              });
            });
          }

          if (unaccountedQty > 0 || unaccountedRev > 0) {
            tableData.push({
              date: fullDateStr,
              orderId: evt.name || `EVENT-${evt.id}`,
              channel: channelName,
              event: evt.name,
              author: `${evt.aggAuthors || 0} Authors`,
              title: '-',
              genre: 'Other',
              subGenre: '-',
              qty: unaccountedQty,
              revenue: unaccountedRev > 0 ? unaccountedRev : 0
            });
          }
        }
      }
    });

    const chartData = Object.values(chartDataMap).sort((a, b) => a.date.localeCompare(b.date));
    const channelData = [
      { name: 'Web Orders', value: channelDataMap.Web },
      { name: 'Events', value: channelDataMap.Events },
      { name: 'Book Fairs', value: channelDataMap['Book Fairs'] }
    ].filter(c => c.value > 0);

    res.json({
      kpis: {
        totalRevenue,
        totalBooksSold,
        totalOrders,
        splits: kpiSplits
      },
      chartData,
      channelData,
      tableData: tableData.sort((a, b) => b.date.localeCompare(a.date))
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to generate sales report' });
  }
});

router.get('/api/admin/reports/sales', verifyToken, isAdmin, async (req, res) => {
  try {
    const period = req.query.period || 'daily';
    const webOrders = await prisma.order.findMany({
      where: { status: { in: ['Completed', 'Delivered', 'Shipped', 'Dispatched'] } },
      include: { items: { include: { book: { include: { author: true, reviews: { select: { rating: true } } } } } } }
    });

    const posOrders = await prisma.posOrder.findMany({
      include: { event: true, items: { include: { book: { include: { author: true, reviews: { select: { rating: true } } } } } } }
    });

    const flatData = [];

    const getDateString = (dateObj) => {
      if (period === 'monthly') {
        return `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}`;
      } else if (period === 'weekly') {
        const d = new Date(dateObj);
        d.setHours(0, 0, 0, 0);
        d.setDate(d.getDate() + 4 - (d.getDay() || 7));
        const yearStart = new Date(d.getFullYear(), 0, 1);
        const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
        return `${d.getFullYear()}-W${String(weekNo).padStart(2, '0')}`;
      } else if (period === 'yearly') {
        return `${dateObj.getFullYear()}`;
      } else if (period === 'lifelong') {
        return 'All Time';
      }
      return dateObj.toISOString().split('T')[0];
    };

    webOrders.forEach(o => {
      const dateStr = getDateString(o.createdAt);
      o.items.forEach(i => {
        flatData.push({
          Period: dateStr,
          Channel: 'Web',
          Event: '-',
          Author: i.book.author.name,
          BookTitle: i.book.title,
          QuantitySold: i.quantity,
          Revenue: i.quantity * i.book.mrp
        });
      });
    });

    posOrders.forEach(po => {
      const dateStr = getDateString(po.createdAt);
      po.items.forEach(i => {
        flatData.push({
          Period: dateStr,
          Channel: 'POS',
          Event: po.event.name,
          Author: i.book.author.name,
          BookTitle: i.book.title,
          QuantitySold: i.quantity,
          Revenue: i.quantity * i.price
        });
      });
    });

    const aggregated = {};
    flatData.forEach(row => {
      const key = `${row.Period}|${row.Channel}|${row.Event}|${row.Author}|${row.BookTitle}`;
      if (!aggregated[key]) {
        aggregated[key] = { ...row };
      } else {
        aggregated[key].QuantitySold += row.QuantitySold;
        aggregated[key].Revenue += row.Revenue;
      }
    });

    const sortedData = Object.values(aggregated).sort((a, b) => b.Period.localeCompare(a.Period) || a.Channel.localeCompare(b.Channel));

    if (sortedData.length === 0) {
      return res.status(404).json({ error: 'No data found for the selected criteria' });
    }

    if (req.query.format === 'json') {
      return res.json(sortedData);
    }

    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Sales Report');

    worksheet.columns = [
      { key: 'Period', width: 20 },
      { key: 'Channel', width: 20 },
      { key: 'Event', width: 30 },
      { key: 'Author', width: 30 },
      { key: 'BookTitle', width: 40 },
      { key: 'QuantitySold', width: 15 },
      { key: 'Revenue', width: 15 }
    ];

    worksheet.mergeCells('A1:G1');
    const titleCell = worksheet.getCell('A1');
    const todayStr = new Date().toISOString().split('T')[0];
    titleCell.value = `SALES REPORT (${period.toUpperCase()} - ${todayStr})`;
    titleCell.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B1A2E' } };

    const headerRow = worksheet.addRow({
      Period: 'Period',
      Channel: 'Channel',
      Event: 'Event',
      Author: 'Author',
      BookTitle: 'Book Title',
      QuantitySold: 'Quantity Sold',
      Revenue: 'Revenue'
    });

    headerRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FF000000' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD4AF37' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
    });

    sortedData.forEach((row) => {
      const addedRow = worksheet.addRow(row);
      addedRow.eachCell((cell) => {
        cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
      });
    });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const today = new Date().toISOString().split('T')[0];
    res.setHeader('Content-Disposition', `attachment; filename=sales_report_${period}_${today}.xlsx`);
    await workbook.xlsx.write(res);
    return res.end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to generate report' });
  }
});

router.get('/api/admin/reports/chart', verifyToken, isAdmin, async (req, res) => {
  try {
    const period = req.query.period || 'daily';
    const webOrders = await prisma.order.findMany({
      where: { status: { in: ['Completed', 'Delivered', 'Shipped', 'Dispatched'] } },
      include: { items: { include: { book: true } } }
    });
    const posOrders = await prisma.posOrder.findMany({
      include: { items: true }
    });

    const getDateString = (dateObj) => {
      if (period === 'monthly') {
        return `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}`;
      } else if (period === 'weekly') {
        const d = new Date(dateObj);
        d.setHours(0, 0, 0, 0);
        d.setDate(d.getDate() + 4 - (d.getDay() || 7));
        const yearStart = new Date(d.getFullYear(), 0, 1);
        const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
        return `${d.getFullYear()}-W${String(weekNo).padStart(2, '0')}`;
      } else if (period === 'yearly') {
        return `${dateObj.getFullYear()}`;
      } else if (period === 'lifelong') {
        return 'All Time';
      }
      return dateObj.toISOString().split('T')[0];
    };

    const aggregated = {};
    webOrders.forEach(o => {
      const dateStr = getDateString(o.createdAt);
      if (!aggregated[dateStr]) aggregated[dateStr] = { name: dateStr, Web: 0, POS: 0 };
      o.items.forEach(i => {
        aggregated[dateStr].Web += i.quantity;
      });
    });

    posOrders.forEach(po => {
      const dateStr = getDateString(po.createdAt);
      if (!aggregated[dateStr]) aggregated[dateStr] = { name: dateStr, Web: 0, POS: 0 };
      po.items.forEach(i => {
        aggregated[dateStr].POS += i.quantity;
      });
    });

    const chartData = Object.values(aggregated).sort((a, b) => a.name.localeCompare(b.name));
    res.json(chartData);
  } catch (err) {
    res.status(500).json({ error: 'Failed to generate chart data' });
  }
});

// 7. Operations/Author Dashboard - Get all orders
router.get('/api/admin/orders/export', verifyToken, isAdmin, async (req, res) => {
  try {
    const { type } = req.query;
    const whereClause = type === 'bulk' ? { isBulk: true } : type === 'web' ? { isBulk: false } : {};

    const orders = await prisma.order.findMany({
      where: whereClause,
      include: { items: { include: { book: { include: { author: true, reviews: { select: { rating: true } } } } } } },
      orderBy: { createdAt: 'desc' }
    });
    const flatData = [];
    orders.forEach(o => {
      o.items.forEach(i => {
        flatData.push({
          OrderId: `ORD-${o.id}`,
          Date: o.createdAt.toISOString().split('T')[0],
          Customer: o.customerName,
          Email: o.customerEmail,
          Phone: o.customerPhone,
          Address: o.address,
          BookTitle: i.book.title,
          Author: i.book.author.name,
          Quantity: i.quantity,
          Amount: o.amount,
          PaymentStatus: o.paymentScreenshot ? 'Paid' : 'Unpaid',
          OrderStatus: i.status,
          TrackingNumber: i.trackingNumber || ''
        });
      });
    });
    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Orders');

    worksheet.columns = [
      { key: 'OrderId', width: 15 },
      { key: 'Date', width: 15 },
      { key: 'Customer', width: 25 },
      { key: 'Email', width: 30 },
      { key: 'Phone', width: 15 },
      { key: 'Address', width: 40 },
      { key: 'BookTitle', width: 30 },
      { key: 'Author', width: 25 },
      { key: 'Quantity', width: 10 },
      { key: 'Amount', width: 15 },
      { key: 'PaymentStatus', width: 15 },
      { key: 'OrderStatus', width: 15 },
      { key: 'TrackingNumber', width: 20 }
    ];

    worksheet.mergeCells('A1:M1');
    const titleCell = worksheet.getCell('A1');
    const titleText = req.query.type === 'bulk' ? 'BULK ORDERS SUMMARY' : 'WEB ORDERS SUMMARY';
    titleCell.value = titleText;
    titleCell.font = { bold: true, size: 14, color: { argb: 'FF000000' } };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF00FFFF' } };

    const headerRow = worksheet.addRow({
      OrderId: 'Order ID',
      Date: 'Date',
      Customer: 'Customer',
      Email: 'Email',
      Phone: 'Phone',
      Address: 'Address',
      BookTitle: 'Book Title',
      Author: 'Author',
      Quantity: 'Quantity',
      Amount: 'Amount',
      PaymentStatus: 'Payment Status',
      OrderStatus: 'Order Status',
      TrackingNumber: 'Tracking Number'
    });

    headerRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FF000000' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
    });

    flatData.forEach((row) => {
      const addedRow = worksheet.addRow(row);
      addedRow.eachCell((cell, colNumber) => {
        cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };

        const header = worksheet.getRow(2).getCell(colNumber).value;
        if (header === 'Payment Status') {
          if (cell.value === 'Paid') cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC6EFCE' } };
          else if (cell.value === 'Unpaid') cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFC7CE' } };
        } else if (header === 'Order Status') {
          if (cell.value === 'Delivered' || cell.value === 'Completed') cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC6EFCE' } };
          else if (cell.value === 'Dispatched') cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF9BC2E6' } };
          else if (['Rejected', 'Cancelled', 'Payment Failed'].includes(cell.value)) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFC7CE' } };
          else cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFEB9C' } };
        } else if (header === 'Amount' || header === 'Quantity') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2EFDA' } };
        } else if (header === 'Order ID' || header === 'Date') {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFCE4D6' } };
        } else {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
        }
      });
    });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename=orders_export.xlsx');
    await workbook.xlsx.write(res);
    return res.end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Export failed' });
  }
});

// Admin Customers Route
router.get('/api/admin/customers', verifyToken, isAdmin, async (req, res) => {
  try {
    const customers = await prisma.customer.findMany({
      include: {
        orders: {
          include: { items: true }
        }
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json(customers);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch customers' });
  }
});

// Delete (Archive) Order
router.delete('/api/admin/orders/:id', verifyToken, isAdmin, async (req, res) => {
  try {
    const orderId = parseInt(req.params.id);
    await prisma.order.update({ where: { id: orderId }, data: { isArchived: true } });
    invalidateCache('admin:dashboard-stats');
    res.json({ success: true });
  } catch (error) {
    console.error('Archive order error:', error);
    res.status(500).json({ error: 'Failed to archive order' });
  }
});

// Restore Order
router.put('/api/admin/orders/:id/restore', verifyToken, isAdmin, async (req, res) => {
  try {
    const orderId = parseInt(req.params.id);
    await prisma.order.update({ where: { id: orderId }, data: { isArchived: false } });
    invalidateCache('admin:dashboard-stats');
    res.json({ success: true });
  } catch (error) {
    console.error('Restore order error:', error);
    res.status(500).json({ error: 'Failed to restore order' });
  }
});

router.get('/api/admin/orders', verifyToken, isAdmin, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    const skip = (page - 1) * limit;

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        skip,
        take: limit,
        select: {
          id: true,
          isArchived: true,
          isBulk: true,
          createdAt: true,
          customerName: true,
          customerEmail: true,
          customerPhone: true,
          address: true,
          subtotal: true,
          deliveryCharges: true,
          bundleDiscount: true,
          amount: true,
          status: true,
          transactionId: true,
          paymentScreenshot: true,
          items: {
            select: {
              id: true,
              quantity: true,
              status: true,
              createdAt: true,
              acceptedAt: true,
              dispatchedAt: true,
              deliveredAt: true,
              trackingNumber: true,
              feedbackCondition: true,
              feedbackRating: true,
              feedbackComments: true,
              book: {
                select: {
                  title: true,
                  coverUrl: true,
                  mrp: true,
                  author: {
                    select: { id: true, name: true, email: true }
                  }
                }
              }
            }
          }
        },
        orderBy: { createdAt: 'desc' }
      }),
      prisma.order.count()
    ]);

    const [pendingCount, toApproveOrders, shippedCount, totalRevenueAgg] = await Promise.all([
      prisma.order.count({ where: { status: 'Pending Verification' } }),
      prisma.orderItem.count({ where: { status: 'Pending' } }),
      prisma.orderItem.count({ where: { status: 'Dispatched' } }),
      prisma.order.aggregate({ _sum: { amount: true }, where: { status: 'Completed' } })
    ]);

    const mapped = orders.map(ord => ({
      id: `ORD-${ord.id.toString().padStart(4, '0')}`,
      dbId: ord.id,
      isArchived: ord.isArchived,
      date: ord.createdAt.toISOString().split('T')[0],
      customer: ord.customerName,
      customerEmail: ord.customerEmail,
      customerPhone: ord.customerPhone,
      address: ord.address,
      subtotal: ord.subtotal || 0,
      deliveryCharges: ord.deliveryCharges || 0,
      bundleDiscount: ord.bundleDiscount || 0,
      isBulk: ord.isBulk,
      items: ord.items.map(i => ({
        id: i.id,
        title: i.book.title,
        coverUrl: i.book.coverUrl,
        qty: i.quantity,
        authorName: i.book.author.name,
        authorId: i.book.author.id,
        authorEmail: i.book.author.email,
        mrp: i.book.mrp,
        status: i.status,
        createdAt: i.createdAt,
        acceptedAt: i.acceptedAt,
        dispatchedAt: i.dispatchedAt,
        deliveredAt: i.deliveredAt,
        trackingNumber: i.trackingNumber,
        feedbackCondition: i.feedbackCondition,
        feedbackRating: i.feedbackRating,
        feedbackComments: i.feedbackComments,
        bookAvgRating: null // Extracted out for speed
      })),
      total: ord.amount,
      status: ord.status === 'Pending Verification' ? 'Pending' : ord.status,
      payment: ord.paymentScreenshot ? 'Paid' : 'Unpaid',
      paymentScreenshot: ord.paymentScreenshot
    }));

    res.json({
      data: mapped,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        pendingVerificationCount: pendingCount,
        toApproveOrders: toApproveOrders,
        shippedCount: shippedCount,
        totalRevenue: totalRevenueAgg._sum.amount || 0
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

router.put('/api/admin/orders/:id/status', verifyToken, isAdmin, async (req, res) => {
  try {
    const orderId = parseInt(req.params.id);
    const { status } = req.body;

    // Fetch current order to check previous status
    const currentOrder = await prisma.order.findUnique({ where: { id: orderId }, include: { items: true } });
    if (!currentOrder) return res.status(404).json({ error: 'Order not found' });

    // Update the order status
    const order = await prisma.order.update({
      where: { id: orderId },
      data: { status }
    });

    // If changing to Cancelled or Rejected from a valid state, we must refund stock!
    if ((status === 'Cancelled' || status === 'Rejected') &&
      (currentOrder.status !== 'Cancelled' && currentOrder.status !== 'Rejected')) {
      for (const item of currentOrder.items) {
        if (item.status !== 'Dispatched' && item.status !== 'Completed' && item.status !== 'Rejected' && item.status !== 'Cancelled') {
          await prisma.book.update({
            where: { id: item.bookId },
            data: { stock: { increment: item.quantity } }
          });
          await prisma.orderItem.update({
            where: { id: item.id },
            data: { status: 'Cancelled' }
          });
        }
      }
    }

    res.json(order);
  } catch (err) {
    res.status(500).json({ error: 'Failed' });
  }
});

router.put('/api/order-items/:id/status', verifyToken, async (req, res) => {
  try {
    let { status } = req.body;

    // Check if buyer has already submitted feedback
    const existing = await prisma.orderItem.findUnique({ where: { id: parseInt(req.params.id) }, include: { book: true } });
    if (!existing) return res.status(404).json({ error: 'Order item not found' });

    if (status === 'Delivered' && existing.feedbackRating != null) {
      status = 'Completed';
    }

    let updateData = { status };
    if (status === 'Delivered' || status === 'Completed') {
      updateData.deliveredAt = new Date();
    } else if (status === 'Accepted') {
      updateData.acceptedAt = new Date();
    } else if (status === 'Dispatched') {
      updateData.dispatchedAt = new Date();
    }

    // Refund stock if cancelled/rejected by admin manually
    if ((status === 'Cancelled' || status === 'Rejected') &&
      (existing.status !== 'Cancelled' && existing.status !== 'Rejected')) {
      await prisma.book.update({
        where: { id: existing.bookId },
        data: { stock: { increment: existing.quantity } }
      });
    }

    const orderItem = await prisma.orderItem.update({
      where: { id: parseInt(req.params.id) },
      data: updateData
    });
    invalidateCache('admin:dashboard-stats');
    res.json(orderItem);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update order status' });
  }
});


router.put('/api/order-items/:id/reject', verifyToken, async (req, res) => {
  try {
    const { reason } = req.body;
    const existing = await prisma.orderItem.findUnique({ where: { id: parseInt(req.params.id) }, include: { book: true } });

    if (!existing || existing.status !== 'Pending Verification') {
      return res.status(400).json({ error: 'Order is no longer pending verification.' });
    }

    if ((req.user.role || '').toUpperCase() !== 'ADMIN') {
      const author = await prisma.author.findUnique({ where: { email: req.user.email } });
      if (!author || existing.book.authorId !== author.id) {
        return res.status(403).json({ error: 'Not authorized to reject this order' });
      }
    }

    const orderItem = await prisma.orderItem.update({
      where: { id: parseInt(req.params.id) },
      data: { status: 'Rejected', rejectionReason: reason },
      include: { order: true, book: true }
    });

    // Refund stock since item was rejected
    if (orderItem.book) {
      await prisma.book.update({
        where: { id: orderItem.bookId },
        data: { stock: { increment: orderItem.quantity } }
      });
    }

    if (orderItem.order && orderItem.order.customerEmail) {
      await sendNotificationEmail(orderItem.order.customerEmail, 'Order Item Rejected', `Your order for book "${orderItem.book.title}" was rejected by the author. Reason: ${reason}`);
    }
    res.json(orderItem);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to reject order' });
  }
});

router.put('/api/order-items/:id/accept', verifyToken, async (req, res) => {
  try {
    const existing = await prisma.orderItem.findUnique({
      where: { id: parseInt(req.params.id) },
      include: { book: true }
    });
    if (!existing || existing.status !== 'Pending Verification') {
      return res.status(400).json({ error: 'Order is not pending verification.' });
    }

    if ((req.user.role || '').toUpperCase() !== 'ADMIN') {
      const author = await prisma.author.findUnique({ where: { email: req.user.email } });
      if (!author || existing.book.authorId !== author.id) {
        return res.status(403).json({ error: 'Not authorized to accept this order' });
      }
    }

    // Removed existing.book.stock < existing.quantity check. Stock was already deducted at order creation.

    const orderItem = await prisma.orderItem.update({
      where: { id: parseInt(req.params.id) },
      data: { status: 'Accepted', acceptedAt: new Date() },
      include: { order: true, book: { include: { author: true, reviews: { select: { rating: true } } } } }
    });

    if (orderItem.order && orderItem.order.customerEmail) {
      await sendNotificationEmail(orderItem.order.customerEmail, 'Order Accepted', `Good news! Your order for the book "${orderItem.book.title}" has been accepted by the author and is being prepared for dispatch.`);
    }
    // Deduct stock immediately
    if (orderItem) {
      // [PRE-LAUNCH] Halt Deductions
      // await prisma.book.update({
      //   where: { id: orderItem.bookId },
      //   data: { stock: { decrement: orderItem.quantity } }
      // });
    }
    // Invalidate cache
    if (orderItem.book?.author?.email) invalidateCache(`author:dashboard:${orderItem.book.author.email}`);
    res.json(orderItem);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to accept order' });
  }
});


router.put('/api/order-items/:id/dispatch', verifyToken, async (req, res) => {
  try {
    const { trackingNumber } = req.body;

    const existing = await prisma.orderItem.findUnique({ where: { id: parseInt(req.params.id) }, include: { book: true } });
    if (!existing || existing.status !== 'Accepted') {
      return res.status(400).json({ error: 'Order must be accepted before dispatch.' });
    }

    if ((req.user.role || '').toUpperCase() !== 'ADMIN') {
      const author = await prisma.author.findUnique({ where: { email: req.user.email } });
      if (!author || existing.book.authorId !== author.id) {
        return res.status(403).json({ error: 'Not authorized to dispatch this order' });
      }
    }

    const now = new Date();
    const expectedDeliveryDate = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000); // 7 days from now

    const orderItem = await prisma.orderItem.update({
      where: { id: parseInt(req.params.id) },
      data: {
        status: 'Dispatched',
        trackingNumber: trackingNumber || 'N/A',
        dispatchedAt: now,
        expectedDeliveryDate
      },
      include: { order: true, book: true }
    });

    if (orderItem.order && orderItem.order.customerEmail) {
      const trackingString = (trackingNumber && trackingNumber !== 'N/A') ? ` Tracking No: ${trackingNumber}` : '';
      await sendNotificationEmail(orderItem.order.customerEmail, 'Order Dispatched', `Your book "${orderItem.book.title}" has been dispatched.${trackingString}`);
    }

    invalidateCache('admin:dashboard-stats');
    res.json(orderItem);

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to dispatch order' });
  }
});

router.put('/api/order-items/:id/acknowledge', verifyToken, async (req, res) => {
  try {
    const { condition, rating, comments, packaging, asExpected, buyAgain } = req.body || {};
    const existing = await prisma.orderItem.findUnique({
      where: { id: parseInt(req.params.id) },
      include: { book: { include: { author: true } }, order: true }
    });

    const orderItem = await prisma.orderItem.update({
      where: { id: parseInt(req.params.id) },
      data: {
        status: 'Delivered',
        deliveredAt: existing.deliveredAt || new Date(),
        feedbackCondition: condition || null,
        feedbackRating: rating ? parseInt(rating) : null,
        feedbackComments: comments || null,
        feedbackPackaging: packaging || null,
        feedbackAsExpected: asExpected || null,
        feedbackBuyAgain: buyAgain || null
      }
    });

    if (rating && existing.order?.customerEmail) {
      await sendNotificationEmail(existing.order.customerEmail, 'Thank You for Your Feedback', `Thank you for providing delivery feedback for "${existing.book?.title}". Your feedback helps us improve our services.`);
    }

    if (req.body.bookRating && existing) {
      await prisma.bookReview.create({
        data: {
          rating: parseInt(req.body.bookRating),
          comment: req.body.bookReviewComment || '',
          reviewerName: existing.order?.customerName || 'Anonymous',
          bookId: existing.bookId
        }
      });
      if (existing.order?.customerEmail) {
        await sendNotificationEmail(existing.order.customerEmail, 'Thank You for Your Review', `Thank you for reviewing "${existing.book?.title}". Your review helps other readers discover great books!`);
      }
    }

    res.json(orderItem);

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to acknowledge order' });
  }
});


// 8. Operations Dashboard - Verify Order
router.post('/api/admin/orders/:id/verify', verifyToken, isAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const existing = await prisma.order.findUnique({ where: { id } });

    if (!existing || existing.status !== 'Pending Verification') {
      return res.status(400).json({ error: 'Order is already processed or not pending verification.' });
    }

    const order = await prisma.order.update({
      where: { id },
      data: { status: 'Completed' },
      include: { items: true }
    });

    invalidateCache('admin:dashboard-stats');
    res.json(order);

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to verify order' });
  }
});

router.post('/api/admin/orders/:id/reject-payment', verifyToken, isAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const existing = await prisma.order.findUnique({ where: { id } });

    if (!existing || existing.status !== 'Pending Verification') {
      return res.status(400).json({ error: 'Order is already processed or not pending verification.' });
    }

    const order = await prisma.order.update({
      where: { id },
      data: { status: 'Payment Not Received' },
      include: { items: true }
    });

    // Refund stock for all items
    for (const item of order.items) {
      if (item.status !== 'Dispatched' && item.status !== 'Completed') {
        await prisma.book.update({
          where: { id: item.bookId },
          data: { stock: { increment: item.quantity } }
        });
      }
    }

    invalidateCache('admin:dashboard-stats');
    res.json(order);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to reject payment' });
  }
});

// 9. Contact Inquiry
router.post('/api/contact', async (req, res) => {
  try {
    const { name, email, message } = req.body;

    // Save to DB
    const inquiry = await prisma.contactInquiry.create({
      data: { name, email, message }
    });

    res.json({ success: true, message: "Inquiry saved" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save inquiry' });
  }
});


// 10. Gallery Events
router.get('/api/gallery', async (req, res) => {
  try {
    const events = await prisma.galleryEvent.findMany({
      orderBy: { date: 'desc' },
      include: { images: { where: { status: 'Approved' } } }
    });
    const now = new Date();
    const filteredEvents = events.filter(e => new Date(e.date) <= now);
    res.json(filteredEvents);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch gallery events' });
  }
});

router.post('/api/admin/gallery', verifyToken, isAdmin, upload.single('photo'), async (req, res) => {
  try {
    const { location, place, city, date, duration, authors, booksSold, type, description } = req.body;
    let photoUrl = '';
    if (req.file) {
      photoUrl = `/uploads/${req.file.filename}`;
    }

    const newEvent = await prisma.galleryEvent.create({
      data: {
        location,
        place,
        city,
        date: new Date(date),
        duration,
        authors: parseInt(authors),
        booksSold: parseInt(booksSold),
        type,
        description,
        photoUrl
      }
    });
    res.status(201).json(newEvent);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to upload gallery event' });
  }
});
router.put('/api/admin/gallery/:id', verifyToken, isAdmin, upload.single('photo'), async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { location, place, city, date, duration, authors, booksSold, type, description } = req.body;
    let updateData = {
      location, place, city, date: new Date(date), duration,
      authors: parseInt(authors), booksSold: parseInt(booksSold), type, description
    };
    if (req.file) {
      updateData.photoUrl = `/uploads/${req.file.filename}`;
    }

    const updated = await prisma.galleryEvent.update({
      where: { id },
      data: updateData
    });
    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update gallery event' });
  }
});

router.delete('/api/admin/gallery/:id', verifyToken, isAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    await prisma.galleryEvent.delete({ where: { id } });
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete gallery event' });
  }
});

router.post('/api/admin/gallery/:id/images', verifyToken, isAdmin, upload.single('photo'), async (req, res) => {
  try {
    const eventId = parseInt(req.params.id);
    const { caption, dateTaken, itemType } = req.body;
    if (!req.file) return res.status(400).json({ error: 'No image uploaded' });

    let galleryEvent;

    if (itemType === 'Library') {
      galleryEvent = await prisma.galleryEvent.findUnique({ where: { libraryId: eventId } });
      if (!galleryEvent) {
        const lib = await prisma.library.findUnique({ where: { id: eventId } });
        if (!lib) return res.status(404).json({ error: 'Library not found' });

        galleryEvent = await prisma.galleryEvent.create({
          data: {
            libraryId: eventId,
            location: lib.name,
            place: lib.airportName || lib.name,
            city: lib.city,
            date: new Date(lib.createdAt),
            duration: 'Ongoing',
            authors: 0,
            booksSold: 0,
            type: lib.type,
            description: `Donation Drive for ${lib.name}`,
            photoUrl: lib.bannerUrl || ''
          }
        });
      }
    } else {
      galleryEvent = await prisma.galleryEvent.findUnique({ where: { eventId } });
      if (!galleryEvent) {
        const evt = await prisma.event.findUnique({ where: { id: eventId } });
        if (!evt) return res.status(404).json({ error: 'Event not found' });

        galleryEvent = await prisma.galleryEvent.create({
          data: {
            eventId,
            location: evt.name,
            place: evt.location,
            city: '',
            date: evt.date ? new Date(evt.date) : new Date(),
            duration: evt.duration || '1 Day',
            authors: 0,
            booksSold: 0,
            type: evt.eventType || 'Literary Event',
            description: evt.description || evt.name,
            photoUrl: evt.bannerUrl || ''
          }
        });
      }
    }

    const image = await prisma.galleryImage.create({
      data: {
        galleryEventId: galleryEvent.id,
        url: `/uploads/${req.file.filename}`,
        caption: caption || null,
        dateTaken: dateTaken ? new Date(dateTaken) : null,
        status: 'Approved'
      }
    });
    res.status(201).json(image);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to add image' });
  }
});

router.delete('/api/admin/gallery/images/:imageId', verifyToken, isAdmin, async (req, res) => {
  try {
    const imageId = parseInt(req.params.imageId);
    await prisma.galleryImage.delete({ where: { id: imageId } });
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete image' });
  }
});

// HELPER FOR RICH EVENT APPROVAL & PAYMENT REMINDER EMAILS
async function sendEventApprovalOrReminderEmail(eventId, authorId, isReminder = false) {
  try {
    const event = await prisma.event.findUnique({ where: { id: eventId } });
    const author = await prisma.author.findUnique({ where: { id: authorId } });
    if (!event || !author || !author.email) return;

    const eventAuthor = await prisma.eventAuthor.findFirst({
      where: { eventId, authorId }
    });

    const isExempt = Boolean(
      eventAuthor?.isFeeExempt ||
      (event?.exemptAuthorIds && Array.isArray(event.exemptAuthorIds) && event.exemptAuthorIds.includes(authorId))
    );

    if (isExempt) {
      if (isReminder) return; // Free registration, no payment reminder needed
      const emailBody = `
        <div style="font-size: 15px; color: #222; line-height: 1.6;">
          <p>Dear <strong>${author.name}</strong>,</p>
          <p>Great news! Your registration for <strong>${event.name}</strong> has been <span style="color: #16a34a; font-weight: bold;">APPROVED</span> by the administrators.</p>
          <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 14px; margin: 18px 0;">
            <p style="margin: 0; color: #166534; font-weight: bold; font-size: 15px;">🎉 Participation Confirmed</p>
            <p style="margin: 4px 0 0; color: #15803d; font-size: 13px;">Your event registration fee has been waived (₹0 fee). Your slot is confirmed!</p>
          </div>
          <div style="text-align: center; margin: 25px 0;">
            <a href="https://puneauthorsassociation.com/dashboard/events" style="background: #1a1a2e; color: #fff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">View Event Details in Dashboard</a>
          </div>
        </div>
      `;
      await sendNotificationEmail(
        author.email,
        `Your Event Registration is Confirmed: ${event.name}`,
        emailWrap(`Registration Approved`, emailBody)
      );
      return;
    }

    // Fetch registered books for this author in this event
    const eventBooks = await prisma.eventBook.findMany({
      where: { eventId, authorId },
      include: { book: true }
    });

    const booksCount = eventBooks.length;
    let expectedFee = 0;
    if (event.registrationFee > 0) {
      if (event.feeType === 'Per Title') {
        expectedFee = (booksCount > 0 ? booksCount : 1) * event.registrationFee;
      } else {
        expectedFee = event.registrationFee;
      }
    }

    const booksListHtml = eventBooks.length > 0
      ? `<div style="margin: 14px 0; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px;">
          <strong style="font-size: 13px; color: #334155; text-transform: uppercase; letter-spacing: 0.5px;">Registered Titles (${eventBooks.length}):</strong>
          <ul style="margin: 8px 0 0; padding-left: 20px; font-size: 13px; color: #475569; line-height: 1.5;">
            ${eventBooks.map(eb => `<li style="margin-bottom: 4px;"><strong>${eb.book?.title || 'Book Title'}</strong>${eb.book?.mrp ? ` (MRP ₹${eb.book.mrp})` : ''}</li>`).join('')}
          </ul>
        </div>`
      : '';

    const headingText = isReminder ? `Payment Reminder: ${event.name}` : `Registration Approved: ${event.name}`;
    const subjectLine = isReminder
      ? `Action Required: Payment Reminder for ${event.name}`
      : `Action Required: Event Registration Approved - ${event.name}`;

    const upiId = "info@puneauthorsassociation.com";
    const { qrUrl, emailOptions } = getPaymentQrAttachment();

    const emailBody = `
      <div style="font-size: 15px; color: #222; line-height: 1.6;">
        <p>Dear <strong>${author.name}</strong>,</p>
        <p>${isReminder ? `This is a reminder to complete your registration payment for <strong>${event.name}</strong> to secure your slot.` : `Great news! Your participation request for <strong>${event.name}</strong> has been <span style="color: #16a34a; font-weight: bold;">APPROVED</span> by the administrators.`}</p>
        
        ${booksListHtml}

        <div style="background: #fffbeb; border: 1.5px solid #fde68a; border-radius: 10px; padding: 18px; margin: 20px 0;">
          <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px dashed #d97706; padding-bottom: 10px; margin-bottom: 12px;">
            <span style="font-size: 14px; font-weight: bold; color: #92400e; text-transform: uppercase; letter-spacing: 0.5px;">Total Amount Payable</span>
            <span style="font-size: 22px; font-weight: 800; color: #b45309;">₹${expectedFee}</span>
          </div>
          <p style="margin: 0 0 12px; font-size: 13px; color: #78350f;">
            ${event.feeType === 'Per Title' ? `Fee calculation: ₹${event.registrationFee} × ${booksCount || 1} titles = ₹${expectedFee}` : `Standard Registration Fee: ₹${expectedFee}`}
          </p>
          <div style="background: #ffffff; border: 1px solid #fef08a; border-radius: 8px; padding: 14px; text-align: center;">
            <p style="margin: 0 0 10px; font-size: 12px; font-weight: bold; color: #1e293b; text-transform: uppercase; letter-spacing: 0.5px;">Scan QR to Pay via Any UPI App (GPay / PhonePe / Paytm):</p>
            <img src="${qrUrl}" alt="UPI QR Code" style="width: 150px; height: 150px; display: inline-block; border: 1px solid #e2e8f0; border-radius: 6px; padding: 4px; background: #fff;" />
            <p style="margin: 10px 0 0; font-size: 13px; font-weight: bold; color: #0f172a;">UPI ID: <span style="font-family: monospace; background: #f1f5f9; padding: 3px 8px; border-radius: 4px; border: 1px solid #e2e8f0;">${upiId}</span></p>
          </div>
        </div>

        <div style="background: #f0f9ff; border: 1px solid #bae6fd; border-radius: 8px; padding: 14px; margin: 18px 0;">
          <h4 style="margin: 0 0 6px; font-size: 14px; color: #0369a1;">⚡ Quick Next Step (Takes 1 Minute):</h4>
          <ol style="margin: 0; padding-left: 20px; font-size: 13px; color: #0c4a6e; line-height: 1.6;">
            <li>Pay <strong>₹${expectedFee}</strong> using UPI or QR Code above.</li>
            <li>Take a screenshot of the payment receipt / note the <strong>Transaction ID / UTR</strong>.</li>
            <li>Click the button below to upload the screenshot and confirm your slot.</li>
          </ol>
        </div>

        <div style="text-align: center; margin: 28px 0 12px;">
          <a href="https://puneauthorsassociation.com/dashboard/events" style="background: #0284c7; color: #ffffff; padding: 14px 30px; text-decoration: none; border-radius: 8px; font-weight: 700; font-size: 15px; display: inline-block; box-shadow: 0 4px 12px rgba(2, 132, 199, 0.35);">
            👉 Upload Payment Proof in Dashboard
          </a>
        </div>
        <p style="text-align: center; font-size: 12px; color: #64748b; margin-top: 6px;">Your registration and table/book display allocation are finalized once payment proof is submitted.</p>
      </div>
    `;

    await sendNotificationEmail(
      author.email,
      subjectLine,
      emailWrap(headingText, emailBody),
      emailOptions
    );
  } catch (err) {
    console.error('Error in sendEventApprovalOrReminderEmail:', err);
  }
}

// EVENT REGISTRATIONS FOR ADMIN
router.post('/api/admin/events/registration', verifyToken, isAdmin, async (req, res) => {
  try {
    const eventId = parseInt(req.body.eventId);
    const authorId = parseInt(req.body.authorId);
    const { books, optInStatus, manualTotalSold, manualTotalRevenue, amountPaid } = req.body;

    if (!eventId || !authorId || isNaN(eventId) || isNaN(authorId)) {
      return res.status(400).json({ error: 'Valid eventId and authorId are required' });
    }

    const existingAuthor = await prisma.eventAuthor.findFirst({
      where: { eventId, authorId }
    });
    const event = await prisma.event.findUnique({ where: { id: eventId } });
    const isFeeExempt = Boolean(
      existingAuthor?.isFeeExempt ||
      (event?.exemptAuthorIds && Array.isArray(event.exemptAuthorIds) && event.exemptAuthorIds.includes(authorId))
    );
    const parsedAmountPaid =
      amountPaid !== undefined && amountPaid !== "" && amountPaid !== null
        ? parseFloat(amountPaid)
        : NaN;
    const normalizedAmountPaid = isFeeExempt
      ? 0
      : (!isNaN(parsedAmountPaid) ? parsedAmountPaid : (existingAuthor?.amountPaid ?? null));

    let nextAuthorDailySales = existingAuthor?.manualDailySales;
    const shouldUpdateClearMeta =
      books && Array.isArray(books) && (req.body.syncBooks === true || books.length > 0);
    if (shouldUpdateClearMeta) {
      const baseMeta =
        nextAuthorDailySales && typeof nextAuthorDailySales === 'object' && !Array.isArray(nextAuthorDailySales)
          ? { ...nextAuthorDailySales }
          : {};
      if (books.length === 0) {
        baseMeta._booksCleared = true;
      } else {
        delete baseMeta._booksCleared;
      }
      nextAuthorDailySales = Object.keys(baseMeta).length > 0 ? baseMeta : null;
    }

    if (existingAuthor) {
      await prisma.eventAuthor.update({
        where: { id: existingAuthor.id },
        data: {
          optInStatus: optInStatus || undefined,
          manualTotalSold: manualTotalSold !== null ? manualTotalSold : undefined,
          manualTotalRevenue: manualTotalRevenue !== null ? manualTotalRevenue : undefined,
          ...(shouldUpdateClearMeta ? { manualDailySales: nextAuthorDailySales } : {}),
          isFeeExempt,
          amountPaid: normalizedAmountPaid
        }
      });
    } else {
      await prisma.eventAuthor.create({
        data: {
          eventId,
          authorId,
          optInStatus: optInStatus || "Registered",
          isFeeExempt,
          manualTotalSold: manualTotalSold !== null ? manualTotalSold : null,
          manualTotalRevenue: manualTotalRevenue !== null ? manualTotalRevenue : null,
          ...(shouldUpdateClearMeta ? { manualDailySales: nextAuthorDailySales } : {}),
          amountPaid: normalizedAmountPaid
        }
      });
    }

    const newStatus = optInStatus || (existingAuthor ? existingAuthor.optInStatus : "Registered");
    const oldStatus = existingAuthor ? existingAuthor.optInStatus : null;

    if (newStatus === 'Approved' && oldStatus !== 'Approved') {
      sendEventApprovalOrReminderEmail(eventId, authorId, false).catch(e => console.error('Failed to send approve email:', e));
    }

    if (books && Array.isArray(books)) {
      const keptBookIds = [];
      for (const b of books) {
        const targetBookId = parseInt(b.bookId || (b.book ? b.book.id : null) || b.id);
        if (!targetBookId || isNaN(targetBookId)) continue;
        keptBookIds.push(targetBookId);

        const existingBook = await prisma.eventBook.findFirst({
          where: { eventId, authorId, bookId: targetBookId }
        });

        const rawCopies = b.actualSent !== undefined ? b.actualSent : b.listedStock;
        const resolvedListedStock = rawCopies !== undefined && rawCopies !== null && rawCopies !== ""
          ? (parseInt(rawCopies) || 0)
          : (existingBook ? existingBook.listedStock : 0);

        const parsedOverrideMrp =
          b.overrideMrp !== undefined
            ? (b.overrideMrp === "" || b.overrideMrp === null || isNaN(parseFloat(b.overrideMrp))
                ? null
                : parseFloat(b.overrideMrp))
            : undefined;
        const parsedReturned =
          b.returnedStock !== undefined && b.returnedStock !== "" && b.returnedStock !== null && !isNaN(parseInt(b.returnedStock))
            ? parseInt(b.returnedStock)
            : undefined;

        if (existingBook) {
          await prisma.eventBook.update({
            where: { id: existingBook.id },
            data: {
              isArchived: false,
              listedStock: resolvedListedStock,
              soldStock: b.soldStock !== undefined ? parseInt(b.soldStock) || 0 : existingBook.soldStock,
              returnedStock: parsedReturned,
              manualDailySales: b.manualDailySales !== undefined ? b.manualDailySales : existingBook.manualDailySales,
              overrideMrp: parsedOverrideMrp !== undefined ? parsedOverrideMrp : existingBook.overrideMrp
            }
          });
        } else {
          await prisma.eventBook.create({
            data: {
              eventId,
              authorId,
              bookId: targetBookId,
              listedStock: resolvedListedStock,
              soldStock: parseInt(b.soldStock) || 0,
              returnedStock: parsedReturned ?? 0,
              manualDailySales: b.manualDailySales || {},
              overrideMrp: parsedOverrideMrp ?? null
            }
          });
        }
      }

      if (req.body.syncBooks === true) {
        await prisma.eventBook.deleteMany({
          where: {
            eventId,
            authorId,
            ...(keptBookIds.length > 0 ? { bookId: { notIn: keptBookIds } } : {})
          }
        });
      }
    }

    const authorRecord = await prisma.author.findUnique({ where: { id: authorId }, select: { email: true } });
    if (authorRecord?.email) {
      invalidateCache(`author:dashboard:${authorRecord.email}`);
      invalidateCache(`author:events:${authorRecord.email}`);
    }
    invalidateCache('author:group-analytics');
    invalidateCache('admin:dashboard-stats');
    res.json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to update registration' });
  }
});

router.delete('/api/admin/events/registration', verifyToken, isAdmin, async (req, res) => {
  try {
    const eventId = parseInt(req.body.eventId);
    const authorId = parseInt(req.body.authorId);
    const { books } = req.body; // array of book ids to remove

    if (!eventId || !authorId) {
      return res.status(400).json({ error: "Missing eventId or authorId" });
    }

    if (books && Array.isArray(books) && books.length > 0) {
      // Delete specific books
      await prisma.eventBook.deleteMany({
        where: {
          eventId,
          authorId,
          bookId: { in: books.map(id => parseInt(id)) }
        }
      });

      // Check if any active books remain for this author in this event
      const remainingBooks = await prisma.eventBook.count({
        where: { eventId, authorId, isArchived: false }
      });

      if (remainingBooks === 0) {
        // Clean up any archived rows too and remove the author completely
        await prisma.eventBook.deleteMany({
          where: { eventId, authorId }
        });
        await prisma.eventAuthor.deleteMany({
          where: { eventId, authorId }
        });
      }
    } else {
      // No books specified, completely remove author and all their books from this event
      await prisma.eventBook.deleteMany({
        where: { eventId, authorId }
      });
      await prisma.eventAuthor.deleteMany({
        where: { eventId, authorId }
      });
    }

    const authorRecord = await prisma.author.findUnique({ where: { id: authorId }, select: { email: true } });
    invalidateAuthorAndAdminCaches(authorRecord?.email);
    invalidateCache('author:group-analytics');
    res.json({ success: true });
  } catch (error) {
    console.error("Error removing participant:", error);
    res.status(500).json({ error: 'Failed to remove participant' });
  }
});
router.get('/api/admin/events/:id/registrations', verifyToken, isAdmin, async (req, res) => {
  try {
    const eventId = parseInt(req.params.id);
    const registrations = await prisma.eventAuthor.findMany({
      where: { eventId, optInStatus: { not: 'Pending' } },
      include: {
        author: {
          include: { books: { where: { isArchived: false } } }
        }
      }
    });

    const eventBooks = await prisma.eventBook.findMany({
      where: { eventId, isArchived: false },
      include: { book: true }
    });

    const posOrders = await prisma.posOrder.findMany({
      where: { eventId, paymentStatus: 'CONFIRMED' },
      include: { items: true }
    });

    const dailySalesMap = {};
    const uniqueDatesSet = new Set();
    const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
    posOrders.forEach(po => {
      const dateStr = formatter.format(po.createdAt);
      uniqueDatesSet.add(dateStr);
      po.items.forEach(poi => {
        if (!dailySalesMap[poi.bookId]) dailySalesMap[poi.bookId] = {};
        dailySalesMap[poi.bookId][dateStr] = (dailySalesMap[poi.bookId][dateStr] || 0) + poi.quantity;
      });
    });
    const uniqueDates = Array.from(uniqueDatesSet).sort();

    const detailedRegistrations = registrations.map(reg => {
      const authorBooks = eventBooks.filter(eb => eb.authorId === reg.authorId).map(ab => ({
        ...ab,
        dailySales: dailySalesMap[ab.bookId] || {}
      }));

      const categoryCounts = {};
      authorBooks.forEach(ab => {
        const cat = ab.book?.category || 'Uncategorized';
        categoryCounts[cat] = (categoryCounts[cat] || 0) + ab.listedStock;
      });

      return {
        ...reg,
        books: authorBooks,
        categoryCounts
      };
    });

    res.json({ registrations: detailedRegistrations, uniqueDates });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to fetch registrations' });
  }
});

router.delete('/api/admin/events/:eventId/author/:authorId', verifyToken, isAdmin, async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    const authorId = parseInt(req.params.authorId);

    await prisma.eventBook.deleteMany({
      where: { eventId, authorId }
    });

    await prisma.eventAuthor.deleteMany({
      where: { eventId, authorId }
    });

    invalidateCache('admin:dashboard-stats');
    res.json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to remove participant' });
  }
});

router.post('/api/admin/events/:eventId/author/:authorId/approve', verifyToken, isAdmin, async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    const authorId = parseInt(req.params.authorId);

    const event = await prisma.event.findUnique({ where: { id: eventId } });
    const existingRegistration = await prisma.eventAuthor.findFirst({
      where: { eventId, authorId }
    });

    const isExempt = Boolean(
      existingRegistration?.isFeeExempt ||
      (event?.exemptAuthorIds && Array.isArray(event.exemptAuthorIds) && event.exemptAuthorIds.includes(authorId))
    );

    if (existingRegistration) {
      await prisma.eventAuthor.update({
        where: { id: existingRegistration.id },
        data: {
          optInStatus: 'Approved',
          isFeeExempt: isExempt,
          ...(isExempt ? { paymentStatus: 'Paid', amountPaid: 0 } : {})
        }
      });
    } else {
      await prisma.eventAuthor.create({
        data: {
          eventId,
          authorId,
          optInStatus: 'Approved',
          isFeeExempt: isExempt,
          paymentStatus: isExempt ? 'Paid' : 'Unpaid',
          amountPaid: isExempt ? 0 : null
        }
      });
    }

    const author = await prisma.author.findUnique({ where: { id: authorId } });
    if (author && event) {
      sendEventApprovalOrReminderEmail(eventId, authorId, false).catch(e => console.error('Failed to send approve email:', e));

      invalidateCache(`author:dashboard:${author.email}`);
      invalidateCache(`author:events:${author.email}`);
    }

    invalidateCache('admin:dashboard-stats');
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to approve' });
  }
});

// REMIND ALL APPROVED UNPAID AUTHORS FOR AN EVENT
router.post('/api/admin/events/:eventId/remind-unpaid', verifyToken, isAdmin, async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    const event = await prisma.event.findUnique({ where: { id: eventId } });
    if (!event) return res.status(404).json({ error: 'Event not found' });

    const eventAuthors = await prisma.eventAuthor.findMany({
      where: {
        eventId,
        optInStatus: 'Approved',
        paymentStatus: { not: 'Paid' },
        isFeeExempt: false
      },
      include: { author: true }
    });

    let count = 0;
    for (const ea of eventAuthors) {
      const isExempt = Boolean(event.exemptAuthorIds && Array.isArray(event.exemptAuthorIds) && event.exemptAuthorIds.includes(ea.authorId));
      if (isExempt) continue;
      if (ea.paymentScreenshot || ea.paymentStatus === 'Pending Verification') continue;

      if (ea.author && ea.author.email) {
        await sendEventApprovalOrReminderEmail(eventId, ea.authorId, true);
        count++;
      }
    }

    res.json({ success: true, count, message: `Payment reminder sent to ${count} authors.` });
  } catch (error) {
    console.error('Failed to send unpaid reminders:', error);
    res.status(500).json({ error: 'Failed to send payment reminders' });
  }
});

// REMIND INDIVIDUAL AUTHOR FOR AN EVENT
router.post('/api/admin/events/:eventId/author/:authorId/remind-payment', verifyToken, isAdmin, async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    const authorId = parseInt(req.params.authorId);

    await sendEventApprovalOrReminderEmail(eventId, authorId, true);
    res.json({ success: true, message: 'Payment reminder sent to author.' });
  } catch (error) {
    console.error('Failed to send individual reminder:', error);
    res.status(500).json({ error: 'Failed to send payment reminder' });
  }
});

router.put('/api/admin/events/:eventId/author/:authorId/transaction', verifyToken, isAdmin, async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    const authorId = parseInt(req.params.authorId);
    const { transactionId } = req.body;

    await prisma.eventAuthor.updateMany({
      where: { eventId, authorId },
      data: { transactionId }
    });

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to update transaction ID' });
  }
});

router.post('/api/admin/events/:eventId/author/:authorId/verify-payment', verifyToken, isAdmin, async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    const authorId = parseInt(req.params.authorId);

    const existingRegistration = await prisma.eventAuthor.findFirst({
      where: { eventId, authorId },
      include: { event: true, author: true }
    });

    if (existingRegistration) {
      const isFeeWaived = Boolean(existingRegistration.isFeeExempt || (existingRegistration.event?.exemptAuthorIds && Array.isArray(existingRegistration.event.exemptAuthorIds) && existingRegistration.event.exemptAuthorIds.includes(authorId)));
      let calcPaid = existingRegistration.amountPaid || 0;
      if (!calcPaid && existingRegistration.event) {
        if (existingRegistration.event.feeType === 'Per Title') {
          const eventBooksCount = await prisma.eventBook.count({ where: { eventId, authorId } });
          calcPaid = (existingRegistration.event.registrationFee || 0) * eventBooksCount;
        } else {
          calcPaid = (existingRegistration.event.registrationFee || 0);
        }
      }

      await prisma.eventAuthor.update({
        where: { id: existingRegistration.id },
        data: {
          optInStatus: 'Registered',
          paymentStatus: 'Paid',
          amountPaid: isFeeWaived ? 0 : calcPaid
        }
      });

      if (existingRegistration.author) {
        invalidateCache(`author:dashboard:${existingRegistration.author.email}`);
        invalidateCache(`author:events:${existingRegistration.author.email}`);

        sendNotificationEmail(
          existingRegistration.author.email,
          `Payment Verified: Event Registration Confirmed - ${existingRegistration.event?.name}`,
          emailWrap(
            `Registration Confirmed!`,
            `<p>Great news! Your payment for the event <strong>${existingRegistration.event?.name}</strong> has been successfully verified.</p>
             <p>Your slot is now confirmed. We look forward to seeing you at the event.</p>`
          )
        ).catch(e => console.error('Failed to send verify email:', e));
      }
      invalidateCache('admin:dashboard-stats');
    }

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to verify payment' });
  }
});

// Admin upload payment proof & record payment on behalf of author
router.post('/api/admin/events/:eventId/author/:authorId/upload-payment', verifyToken, isAdmin, upload.single('paymentScreenshot'), async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    const authorId = parseInt(req.params.authorId);
    const transactionId = req.body.transactionId || 'ADMIN-RECORDED';
    const paymentStatus = req.body.paymentStatus || 'Paid';
    const optInStatus = req.body.optInStatus || 'Registered';
    const paymentScreenshot = req.file ? `/uploads/${req.file.filename}` : (req.body.paymentScreenshotUrl || null);

    const event = await prisma.event.findUnique({ where: { id: eventId } });
    if (!event) return res.status(404).json({ error: 'Event not found' });

    const author = await prisma.author.findUnique({ where: { id: authorId } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    let existingRegistration = await prisma.eventAuthor.findFirst({
      where: { eventId, authorId }
    });

    let calcPaid = req.body.amountPaid !== undefined && req.body.amountPaid !== '' ? parseFloat(req.body.amountPaid) : null;
    if (calcPaid === null || isNaN(calcPaid)) {
      if (event.feeType === 'Per Title') {
        const eventBooksCount = await prisma.eventBook.count({ where: { eventId, authorId } });
        calcPaid = (event.registrationFee || 0) * (eventBooksCount || 1);
      } else {
        calcPaid = event.registrationFee || 0;
      }
    }

    if (existingRegistration) {
      existingRegistration = await prisma.eventAuthor.update({
        where: { id: existingRegistration.id },
        data: {
          ...(paymentScreenshot && { paymentScreenshot }),
          transactionId,
          paymentStatus,
          optInStatus,
          amountPaid: calcPaid
        }
      });
    } else {
      existingRegistration = await prisma.eventAuthor.create({
        data: {
          eventId,
          authorId,
          paymentScreenshot,
          transactionId,
          paymentStatus,
          optInStatus,
          amountPaid: calcPaid
        }
      });
    }

    invalidateCache(`author:dashboard:${author.email}`);
    invalidateCache(`author:events:${author.email}`);
    invalidateCache('admin:dashboard-stats');

    if (paymentStatus === 'Paid') {
      sendNotificationEmail(
        author.email,
        `Payment Received: Event Registration Confirmed - ${event.name}`,
        emailWrap(
          `Payment Recorded & Registration Confirmed!`,
          `<p>Dear ${author.name},</p>
           <p>Your payment of <strong>₹${calcPaid}</strong> (Ref / Txn ID: <code>${transactionId}</code>) for the event <strong>${event.name}</strong> has been recorded and verified.</p>
           <p>Your slot is now confirmed. We look forward to your active participation!</p>`
        )
      ).catch(e => console.error('Failed to send payment confirmation email:', e));
    }

    res.json({ 
      success: true, 
      message: 'Payment recorded and confirmed successfully',
      registration: existingRegistration 
    });
  } catch (error) {
    console.error('Error in admin upload-payment:', error);
    res.status(500).json({ error: 'Failed to record payment on behalf of author' });
  }
});

router.post('/api/admin/events/:eventId/author/:authorId/reject-payment', verifyToken, isAdmin, async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    const authorId = parseInt(req.params.authorId);

    const existingRegistration = await prisma.eventAuthor.findFirst({
      where: { eventId, authorId },
      include: { event: true, author: true }
    });

    if (existingRegistration) {
      await prisma.eventAuthor.update({
        where: { id: existingRegistration.id },
        data: {
          paymentScreenshot: null,
          transactionId: null,
          paymentStatus: 'Rejected'
        }
      });

      if (existingRegistration.author) {
        invalidateCache(`author:dashboard:${existingRegistration.author.email}`);
        invalidateCache(`author:events:${existingRegistration.author.email}`);

        sendNotificationEmail(
          existingRegistration.author.email,
          `Action Required: Payment Verification Failed - ${existingRegistration.event?.name}`,
          emailWrap(
            `Payment Verification Failed`,
            `<p>Unfortunately, we could not verify your payment for the event <strong>${existingRegistration.event?.name}</strong>.</p>
             <p><strong>Next Step:</strong> Please log back into your Author Dashboard, double-check your Transaction ID and re-upload a clear screenshot of your payment.</p>
             <p>If you believe this was a mistake, please reach out to the support team.</p>`
          )
        ).catch(e => console.error('Failed to send reject payment email:', e));
      }
    }

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to reject payment' });
  }
});

router.post('/api/admin/events/:eventId/author/:authorId/reject', verifyToken, isAdmin, async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    const authorId = parseInt(req.params.authorId);
    const { reason } = req.body;

    const existingRegistration = await prisma.eventAuthor.findFirst({
      where: { eventId, authorId }
    });

    if (existingRegistration && existingRegistration.optInStatus !== 'Rejected') {
      await prisma.eventAuthor.update({
        where: { id: existingRegistration.id },
        data: {
          optInStatus: 'Rejected',
          rejectionReason: reason || 'Not specified'
        }
      });
    } else if (!existingRegistration) {
      await prisma.eventAuthor.create({
        data: {
          eventId,
          authorId,
          optInStatus: 'Rejected',
          rejectionReason: reason || 'Not specified'
        }
      });
    }

    if (!existingRegistration || (existingRegistration && existingRegistration.optInStatus !== 'Rejected')) {

      // Restore reserved stock since registration was rejected
      const eventBooks = await prisma.eventBook.findMany({
        where: { eventId, authorId }
      });

      for (const eb of eventBooks) {
        const uncommittedStock = eb.listedStock - (eb.soldStock || 0);
        if (uncommittedStock > 0) {
          await prisma.book.update({
            where: { id: eb.bookId },
            data: { stock: { increment: uncommittedStock } }
          });
          await prisma.eventBook.update({
            where: { id: eb.id },
            data: { listedStock: (eb.soldStock || 0) }
          });
        }
      }
    }

    const author = await prisma.author.findUnique({ where: { id: authorId } });
    const event = await prisma.event.findUnique({ where: { id: eventId } });
    if (author && event) {
      sendNotificationEmail(
        author.email,
        `Event Registration Update: ${event.name}`,
        emailWrap(
          `Registration Update`,
          `<p>We are writing to inform you about an update regarding your registration for the event <strong>${event.name}</strong>.</p>
           <p>Unfortunately, your registration has not been approved at this time.</p>
           ${reason ? `<p><strong>Reason provided by administration:</strong> ${reason}</p>` : ''}
           <p>If you have any questions, please reach out to our support team.</p>`
        )
      ).catch(e => console.error('Failed to send reject email:', e));

      invalidateCache(`author:dashboard:${author.email}`);
      invalidateCache(`author:events:${author.email}`);
    }

    invalidateCache('admin:dashboard-stats');
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to reject' });
  }
});

// --- FORMS MANAGEMENT ---



// --- QUERIES (SUPPORT) ---



// --- DYNAMIC AUTHOR FIELDS ---
router.get('/api/admin/author-fields', verifyToken, isAdmin, (req, res) => {
  try {
    const settings = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'settings.json')));
    res.json(settings.authorDynamicFields || []);
  } catch (e) {
    res.json([]);
  }
});

router.get('/api/author-fields', (req, res) => {
  try {
    const settings = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'settings.json')));
    res.json(settings.authorDynamicFields || []);
  } catch (e) {
    res.json([]);
  }
});

router.post('/api/admin/author-fields', verifyToken, isAdmin, (req, res) => {
  try {
    const fields = req.body.fields;
    const settingsPath = require('path').join(__dirname, 'settings.json');
    let settings = {};
    if (require('fs').existsSync(settingsPath)) {
      settings = JSON.parse(require('fs').readFileSync(settingsPath));
    }
    settings.authorDynamicFields = fields;
    require('fs').writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to save fields' });
  }
});

router.put('/api/author/profile/extra', verifyToken, async (req, res) => {
  try {
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(404).json({ error: "Author not found" });
    await prisma.author.update({
      where: { id: author.id },
      data: { extraData: req.body.extraData }
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update extra data' });
  }
});


// Note: /api/admin/author-fields (GET+POST) and /api/author/profile/extra (PUT) are defined above.
// Duplicate definitions removed to prevent conflicting logic.



// --- AUTHOR EVENTS MANAGEMENT ---
router.get('/api/author/events', verifyToken, async (req, res) => {
  try { await autoUpdatePastEvents(); } catch (e) {}
  const cacheKey = `author:events:${req.user.email}`;
  const cached = getCache(cacheKey);
  if (cached) return res.json(cached);
  try {
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    const eventInvites = await prisma.eventAuthor.findMany({
      where: {
        authorId: author.id
      },
      include: { event: true }
    });

    const books = await prisma.book.findMany({ where: { authorId: author.id, status: 'Approved' } });
    const listedBooks = await prisma.eventBook.findMany({
      where: { authorId: author.id, isArchived: false },
      include: { book: true }
    });

    // All past events (for the gallery / history section in author dashboard)
    const pastEvents = await prisma.event.findMany({
      where: { status: { in: ['Past', 'Legacy Archive'] } },
      orderBy: { date: 'desc' },
      include: {
        _count: { select: { eventAuthors: { where: { optInStatus: 'Registered' } }, eventBooks: true } }
      }
    });

    const invitedEventIds = eventInvites.map(ei => ei.eventId);
    const availableEvents = await prisma.event.findMany({
      where: {
        id: { notIn: invitedEventIds },
        status: { in: ['Upcoming', 'Upcoming/Live'] }
      },
      orderBy: { createdAt: 'desc' }
    });

    const parseEventDateHelper = (dateStr) => {
      if (!dateStr) return new Date(0);
      try {
        const str = typeof dateStr === 'string' ? dateStr : String(dateStr);
        const d = new Date(str.replace(/-/g, ' '));
        return isNaN(d.getTime()) ? new Date(0) : d;
      } catch (e) {
        return new Date(0);
      }
    };

    const allAuthors = await prisma.author.findMany({ select: { createdAt: true, groupJoiningDate: true } });

    const attachParticipation = (evt) => {
      const evTime = parseEventDateHelper(evt.date || evt.startDate).getTime();
      let eligibleAuthorsCount = evt.aggEligibleAuthors;
      if (eligibleAuthorsCount == null) {
        eligibleAuthorsCount = allAuthors.filter(a => {
          const joinDate = a.groupJoiningDate ? new Date(a.groupJoiningDate) : new Date(a.createdAt);
          joinDate.setHours(0, 0, 0, 0);
          return evTime >= joinDate.getTime();
        }).length;
      }
      const isPastOrArchive = evt.isLegacy || evt.status === 'Past' || evt.status === 'Legacy Archive';
      const evtAuthors = isPastOrArchive ? (evt.aggAuthors != null ? evt.aggAuthors : 'NA') : (evt._count?.eventAuthors || 0);
      evt.participationPercentage = eligibleAuthorsCount === 0 || evtAuthors === 'NA' ? 0 : Math.round((Number(evtAuthors) / eligibleAuthorsCount) * 100);
      return evt;
    };

    pastEvents.forEach(attachParticipation);
    availableEvents.forEach(ae => {
      if (ae.status === 'Upcoming' && isEventLiveToday(ae)) {
        ae.status = 'Live';
      }
      attachParticipation(ae);
      const isAvailExempt = Boolean(Array.isArray(ae.exemptAuthorIds) && ae.exemptAuthorIds.includes(author.id));
      ae.isFeeExempt = isAvailExempt;
    });
    eventInvites.forEach(ei => {
      const isExempt = Boolean(ei.isFeeExempt || (ei.event?.exemptAuthorIds && Array.isArray(ei.event.exemptAuthorIds) && ei.event.exemptAuthorIds.includes(author.id)));
      ei.isFeeExempt = isExempt;
      if (ei.event) {
        if (isEventPastHelper(ei.event) && ei.event.status !== 'Legacy Archive') {
          ei.event.status = 'Past';
        } else if (ei.event.status === 'Upcoming' && isEventLiveToday(ei.event)) {
          ei.event.status = 'Live';
        }
        attachParticipation(ei.event);
        ei.event.isFeeExempt = isExempt;
      }
    });

    const result = { eventInvites, books, listedBooks, pastEvents, availableEvents };
    setCache(cacheKey, result, 30 * 1000);
    res.json(result);
  } catch (error) {
    console.error('Error fetching author events:', error);
    res.status(500).json({ error: 'Failed to fetch events', details: error.message });
  }
});

router.get('/api/author/book-performance', verifyToken, async (req, res) => {
  try {
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    const eventAuthors = await prisma.eventAuthor.findMany({
      where: {
        authorId: author.id,
        optInStatus: { in: ['Registered', 'Approved'] }
      },
      include: {
        event: true
      }
    });

    const posOrders = await prisma.posOrder.findMany({
      where: {
        authorId: author.id,
        paymentStatus: 'CONFIRMED'
      },
      include: {
        items: {
          include: { book: true }
        }
      }
    });

    const listedBooks = await prisma.eventBook.findMany({
      where: { authorId: author.id, isArchived: false },
      include: { book: true }
    });

    const performanceData = [];

    eventAuthors.forEach(ea => {
      const isBookFair = ea.event?.eventType === 'Book Fair' || ea.event?.name?.toLowerCase().includes('fair');
      if (!isBookFair) return;

      const eventId = ea.eventId;
      const eventOrders = posOrders.filter(po => po.eventId === eventId);

      const bookDataMap = {}; // title -> data
      let hasPosData = false;

      const effectiveInvestment = (ea.investment && ea.investment > 0) ? ea.investment : (ea.amountPaid || 0);

      eventOrders.forEach(po => {
        po.items.forEach(item => {
          hasPosData = true;
          const title = item.book ? item.book.title : 'Unknown Book';
          if (!bookDataMap[title]) {
            bookDataMap[title] = {
              eventId: ea.eventId,
              eventName: ea.event.name,
              date: ea.event.date,
              bookTitle: title,
              booksSold: 0,
              revenue: 0,
              investment: effectiveInvestment
            };
          }
          bookDataMap[title].booksSold += item.quantity;
          bookDataMap[title].revenue += item.price * item.quantity;
        });
      });

      if (!hasPosData) {
        if (ea.manualTotalRevenue > 0 || ea.manualTotalSold > 0) {
          performanceData.push({
            eventId: ea.eventId,
            eventName: ea.event.name,
            date: ea.event.date,
            bookTitle: 'Manual Aggregation',
            booksSold: ea.manualTotalSold || 0,
            revenue: ea.manualTotalRevenue || 0,
            investment: effectiveInvestment
          });
        } else {
          const eventBooks = listedBooks.filter(lb => lb.eventId === ea.eventId);
          let foundManualSales = false;
          eventBooks.forEach(eb => {
            if (eb.soldStock > 0) {
              foundManualSales = true;
              const price = eb.overrideMrp || eb.book?.mrp || 0;
              performanceData.push({
                eventId: ea.eventId,
                eventName: ea.event.name,
                date: ea.event.date,
                bookTitle: eb.book?.title || 'Unknown Book',
                booksSold: eb.soldStock,
                revenue: eb.soldStock * price,
                investment: effectiveInvestment
              });
            }
          });
          if (!foundManualSales) {
            performanceData.push({
              eventId: ea.eventId,
              eventName: ea.event.name,
              date: ea.event.date,
              bookTitle: 'No Sales Yet',
              booksSold: 0,
              revenue: 0,
              investment: effectiveInvestment
            });
          }
        }
      } else {
        Object.values(bookDataMap).forEach(data => performanceData.push(data));
      }
    });

    // Add Web Orders to Performance Data
    const webOrderItems = await prisma.orderItem.findMany({
      where: {
        book: { authorId: author.id },
        status: { in: ['Pending Verification', 'Accepted', 'Dispatched', 'Completed', 'Delivered'] }
      },
      include: {
        book: true,
        order: { select: { createdAt: true } }
      }
    });

    const webOrderMap = {};
    webOrderItems.forEach(item => {
      const title = item.book ? item.book.title : 'Unknown Book';
      // Default to today if order.createdAt is missing
      const orderDate = item.order?.createdAt ? new Date(item.order.createdAt) : new Date();
      const dateStr = orderDate.toISOString().split('T')[0];
      const key = `${title}_${dateStr}`;

      if (!webOrderMap[key]) {
        webOrderMap[key] = {
          eventId: 999999, // Dummy ID for Web Orders
          eventName: 'Web Orders',
          date: orderDate.toISOString(),
          bookTitle: title,
          booksSold: 0,
          revenue: 0,
          investment: 0
        };
      }
      webOrderMap[key].booksSold += item.quantity;
      webOrderMap[key].revenue += (item.book?.mrp || 0) * item.quantity;
    });

    Object.values(webOrderMap).forEach(wo => performanceData.push(wo));

    res.json(performanceData);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch book performance' });
  }
});

router.get('/api/author/group-analytics', verifyToken, async (req, res) => {
  const cacheKey = 'author:group-analytics';
  const cached = getCache(cacheKey);
  if (cached) return res.json(cached);

  try {
    const [allAuthors, allBooks, allEvents, libraries, webAgg, webItemsAgg, orders, posItems] = await Promise.all([
      prisma.author.findMany({
        where: { isArchived: false, status: { notIn: ['Archived', 'Rejected'] } },
        select: {
          id: true,
          name: true,
          createdAt: true,
          groupJoiningDate: true,
          aggParticipatedEvents: true,
          aggEligibleEvents: true,
          eventAuthors: {
            select: { id: true, eventId: true, optInStatus: true }
          }
        }
      }),
      prisma.book.findMany({
        where: { isArchived: false, status: 'Approved' },
        select: { id: true, genre: true, mrp: true }
      }),
      prisma.event.findMany({
        where: { isArchived: false },
        select: {
          id: true,
          name: true,
          date: true,
          duration: true,
          eventType: true,
          category: true,
          aggSold: true,
          aggRevenue: true,
          status: true,
          createdAt: true,
          eventAuthors: {
            select: { manualTotalSold: true, manualTotalRevenue: true }
          },
          eventBooks: {
            where: { isArchived: false },
            select: {
              bookId: true,
              soldStock: true,
              overrideMrp: true,
              book: { select: { mrp: true } }
            }
          },
          posOrders: {
            where: { paymentStatus: 'CONFIRMED' },
            select: { totalAmount: true, items: { select: { bookId: true, quantity: true, price: true } } }
          }
        },
        orderBy: { id: 'asc' }
      }),
      prisma.library.findMany({
        where: { isArchived: false },
        select: { id: true, name: true, type: true }
      }),
      prisma.order.aggregate({
        _sum: { amount: true },
        where: { status: { in: ['Completed', 'Delivered', 'Shipped', 'Dispatched'] } }
      }),
      prisma.orderItem.aggregate({
        _sum: { quantity: true },
        where: {
          order: { status: { in: ['Completed', 'Delivered', 'Shipped', 'Dispatched'] } },
          status: { notIn: ['Cancelled', 'Rejected'] }
        }
      }),
      prisma.order.findMany({
        where: { isArchived: false, isBulk: false, status: { not: 'Cancelled' } },
        select: { id: true, status: true, createdAt: true, items: { select: { status: true, createdAt: true } } }
      }),
      prisma.posOrderItem.findMany({
        where: { posOrder: { paymentStatus: 'CONFIRMED' } },
        select: {
          quantity: true,
          price: true,
          book: { select: { genre: true } }
        }
      })
    ]);

    let totalAirportLibraries = 0;
    let totalOtherLibraries = 0;
    libraries.forEach(l => {
      const isAirport = l.type === 'Airport Library' || (l.type || '').toLowerCase().includes('airport') || (l.name || '').toLowerCase().includes('airport');
      if (isAirport) totalAirportLibraries++;
      else totalOtherLibraries++;
    });

    let totalBookFairs = 0;
    let totalLiteraryEvents = 0;
    let eventsBooksSold = 0;
    let eventsRevenue = 0;

    const eventsChartData = allEvents.map(evt => {
      const name = (evt.name || '').toLowerCase();
      const isBookFair = evt.eventType === 'Book Fair' || name.includes('book fair') || name.includes('fair') || name.includes('srinagar') || name.includes('dehradun') || name.includes('bengali mela') || name.includes('diwali stall');
      if (isBookFair) totalBookFairs++;
      else totalLiteraryEvents++;

      const { sold: books, revenue: rev } = computeEventRevenueAndSold(evt);

      if (!['Proposed', 'Rejected', 'Pending Approval'].includes(evt.status)) {
        eventsBooksSold += (Number(books) || 0);
        eventsRevenue += (Number(rev) || 0);
      }

      return {
        id: evt.id,
        name: evt.name,
        date: evt.date,
        eventType: evt.eventType || (isBookFair ? 'Book Fair' : 'Literary Event'),
        category: evt.category || 'Other',
        booksSold: Number(books) || 0,
        revenue: Number(rev) || 0
      };
    });

    const webRevenue = webAgg._sum.amount || 0;
    const webBooksSold = webItemsAgg._sum.quantity || 0;
    const totalRevenue = webRevenue + eventsRevenue;
    const totalBooksSold = webBooksSold + eventsBooksSold;

    const activeOrders = orders.filter(o => o.status !== 'Completed' && o.status !== 'Dispatched' && o.status !== 'Delivered');
    let delayedOrdersCount = 0;
    const now = Date.now();
    orders.forEach(o => {
      if (o.status === 'Completed' || o.status === 'Dispatched' || o.status === 'Delivered') return;
      const hours = (now - new Date(o.createdAt).getTime()) / (1000 * 3600);
      if (o.items && o.items.length > 0) {
        if (o.items.some(it => {
          const iHours = (now - new Date(it.createdAt || o.createdAt).getTime()) / (1000 * 3600);
          if ((it.status === 'Pending Verification' || it.status === 'Pending') && iHours > 24) return true;
          if (it.status === 'Accepted' && iHours > 48) return true;
          return false;
        })) {
          delayedOrdersCount++;
        }
      } else if (hours > 24) {
        delayedOrdersCount++;
      }
    });
    const delayedOrdersRate = orders.length ? Math.round((delayedOrdersCount / orders.length) * 100) : 0;
    const pendingOrdersCount = activeOrders.length;

    const topParticipatingAuthors = allAuthors.map(author => {
      const joinDate = author.groupJoiningDate
        ? new Date(author.groupJoiningDate)
        : (author.createdAt ? new Date(author.createdAt) : new Date(0));
      const joinDayStart = new Date(joinDate);
      if (!isNaN(joinDayStart.getTime())) joinDayStart.setHours(0, 0, 0, 0);

      const eligibleEvents = allEvents.filter(ev => {
        const evDateStr = ev.date || ev.createdAt;
        if (!evDateStr) return true;
        const evTime = parseEventDateHelper(evDateStr)?.getTime() || 0;
        return isNaN(joinDayStart.getTime()) || evTime >= joinDayStart.getTime() || evTime === 0;
      });

      let participatedCount = 0;
      if (typeof author.aggParticipatedEvents === 'number' && author.aggParticipatedEvents > 0) {
        participatedCount = author.aggParticipatedEvents;
      } else {
        participatedCount = (author.eventAuthors || []).filter(ea =>
          ea && !['Pending', 'Rejected', 'Awaiting Approval', 'Pending Approval'].includes(ea.optInStatus)
        ).length;
      }

      const total = (typeof author.aggEligibleEvents === 'number' && author.aggEligibleEvents > 0)
        ? author.aggEligibleEvents
        : (eligibleEvents.length || allEvents.length || 1);

      const percentage = total === 0 ? 0 : Math.min(100, Math.round((participatedCount / total) * 100));
      return { name: author.name, percentage, participated: participatedCount, total };
    })
    .sort((a, b) => b.percentage - a.percentage || b.participated - a.participated)
    .slice(0, 20);

    const genreCount = {};
    allBooks.forEach(b => {
      const g = b.genre || 'Other';
      genreCount[g] = (genreCount[g] || 0) + 1;
    });
    posItems.forEach(pi => {
      const g = pi.book?.genre || 'Other';
      genreCount[g] = (genreCount[g] || 0) + pi.quantity;
    });

    const categoryChartData = Object.entries(genreCount)
      .filter(([name]) => !['Others', 'Uncategorized', 'N/A', 'Unknown'].includes(name))
      .map(([name, sales]) => ({ name, sales }))
      .sort((a, b) => b.sales - a.sales)
      .slice(0, 6);

    const validEvents = allEvents.filter(e => !e.isArchived && e.status !== 'Proposed' && e.status !== 'Rejected' && e.status !== 'Pending Approval');
    const totalEventsOrganized = validEvents.length;
    const totalBooksSoldEvents = validEvents.reduce((acc, evt) => acc + computeEventRevenueAndSold(evt).sold, 0);

    const nowTime = Date.now();
    const forthcomingEvents = validEvents.filter(e => {
      if (!e.date) return false;
      const d = new Date(e.date).getTime();
      return !isNaN(d) && d > nowTime;
    }).length;

    const totalGrossRevenueEvents = validEvents.reduce((acc, evt) => acc + computeEventRevenueAndSold(evt).revenue, 0);

    const result = {
      kpis: {
        totalEventsOrganized,
        totalBooksSold: totalBooksSoldEvents,
        forthcomingEvents,
        totalGrossRevenue: totalGrossRevenueEvents,
        totalAuthors: allAuthors.length,
        totalBooks: allBooks.length,
        totalBookFairs,
        totalLiteraryEvents,
        totalAirportLibraries,
        totalOtherLibraries,
        totalRevenue,
        delayedOrdersRate,
        pendingOrdersCount
      },
      topParticipatingAuthors,
      categoryChartData,
      eventsChartData
    };

    setCache(cacheKey, result, 60 * 1000);
    res.json(result);
  } catch (err) {
    console.error('Error fetching group analytics for author:', err);
    res.status(500).json({ error: 'Failed to fetch group analytics' });
  }
});

router.put('/api/author/book-performance/:eventId/investment', verifyToken, async (req, res) => {
  try {
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    const eventId = parseInt(req.params.eventId);
    const { investment } = req.body;

    if (isNaN(investment)) return res.status(400).json({ error: 'Invalid investment value' });

    await prisma.eventAuthor.updateMany({
      where: { authorId: author.id, eventId },
      data: { investment: parseFloat(investment) }
    });

    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update investment' });
  }
});

router.post('/api/author/events/:eventId/opt-in', verifyToken, upload.single('paymentScreenshot'), async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    let booksToLink = [];
    if (req.body.booksToLink) {
      booksToLink = JSON.parse(req.body.booksToLink);
    }

    const author = await prisma.author.findUnique({ where: { email: req.user.email } });

    // ── Idempotency guard: prevent duplicate registrations ──
    const existingRecord = await prisma.eventAuthor.findFirst({ where: { eventId, authorId: author.id } });
    if (existingRecord && (existingRecord.optInStatus === 'Pending Approval' || existingRecord.optInStatus === 'Registered')) {
      return res.status(409).json({ error: `You have already registered for this event (status: ${existingRecord.optInStatus}). Duplicate submissions are not allowed.` });
    }

    let paymentScreenshot = null;
    if (req.file) {
      paymentScreenshot = `/uploads/${req.file.filename}`;
    }
    const transactionId = req.body.transactionId || null;

    const event = await prisma.event.findUnique({ where: { id: eventId } });
    if (!event) return res.status(404).json({ error: 'Event not found' });

    // Payment screenshot is no longer required at the time of registration/opt-in
    // It will be requested after admin approval.

    // Wrap the entire process in a transaction to prevent partial updates and stock generation exploits
    await prisma.$transaction(async (tx) => {
      // ── STEP 1: Restore any previously committed stock back to Book.stock ──
      const previousEventBooks = await tx.eventBook.findMany({
        where: { eventId, authorId: author.id },
        include: { book: true }
      });
      for (const prev of previousEventBooks) {
        const uncommittedStock = prev.listedStock - prev.soldStock;
        if (uncommittedStock > 0) {
          await tx.book.update({
            where: { id: prev.bookId },
            data: { stock: { increment: uncommittedStock } }
          });
        }
      }

      // ── STEP 2: Validate new listing quantities against current (now-restored) Book.stock ──
      if (booksToLink && booksToLink.length > 0) {
        for (const b of booksToLink) {
          const book = await tx.book.findUnique({ where: { id: parseInt(b.bookId) } });
          if (!book) {
            throw new Error(`Book not found (ID: ${b.bookId})`);
          }
          const requested = parseInt(b.stock);
          if (requested <= 0) {
            throw new Error(`Listed quantity must be at least 1 for "${book.title}"`);
          }
          if (book.stock < requested) {
            throw new Error(`Insufficient stock for "${book.title}". You have ${book.stock} available but listed ${requested}.`);
          }
        }
      }

      // ── STEP 3: Create or Update EventAuthor status (handles authors not in original broadcast) ──
      const existingTxAuthor = await tx.eventAuthor.findFirst({ where: { eventId, authorId: author.id } });
      const isAuthorFeeExempt = Boolean(existingTxAuthor?.isFeeExempt || (event.exemptAuthorIds && Array.isArray(event.exemptAuthorIds) && event.exemptAuthorIds.includes(author.id)));
      if (existingTxAuthor) {
        await tx.eventAuthor.update({
          where: { id: existingTxAuthor.id },
          data: {
            optInStatus: 'Pending Approval',
            isFeeExempt: isAuthorFeeExempt,
            paymentStatus: isAuthorFeeExempt ? 'Paid' : (existingTxAuthor.paymentStatus || 'Unpaid'),
            ...(paymentScreenshot && { paymentScreenshot }),
            ...(transactionId && { transactionId }),
          }
        });
      } else {
        await tx.eventAuthor.create({
          data: {
            eventId,
            authorId: author.id,
            optInStatus: 'Pending Approval',
            isFeeExempt: isAuthorFeeExempt,
            paymentStatus: isAuthorFeeExempt ? 'Paid' : 'Unpaid',
            ...(paymentScreenshot && { paymentScreenshot }),
            ...(transactionId && { transactionId }),
          }
        });
      }

      // ── STEP 4: Archive removed EventBook records ──
      const incomingBookIds = booksToLink ? booksToLink.map(b => parseInt(b.bookId)) : [];
      await tx.eventBook.updateMany({
        where: { eventId, authorId: author.id, bookId: { notIn: incomingBookIds } },
        data: { isArchived: true }
      });

      // ── STEP 5: Deduct new listedStock from Book.stock and update/create EventBook records ──
      const lowStockBooksAfterEvent = [];
      if (booksToLink && booksToLink.length > 0) {
        for (const b of booksToLink) {
          const requested = parseInt(b.stock);
          const bookId = parseInt(b.bookId);

          const existingEb = await tx.eventBook.findFirst({
            where: { eventId, authorId: author.id, bookId }
          });

          if (existingEb) {
            await tx.eventBook.update({
              where: { id: existingEb.id },
              data: {
                listedStock: { increment: requested },
                isArchived: false
              }
            });
          } else {
            await tx.eventBook.create({
              data: {
                eventId,
                authorId: author.id,
                bookId,
                listedStock: requested,
                overrideMrp: b.overrideMrp || null
              }
            });
          }

          // Deduct listed stock from Book.stock
          const bookAfterDeduct = await tx.book.update({
            where: { id: bookId },
            data: { stock: { decrement: requested } },
            include: { author: true }
          });

          if (bookAfterDeduct.stock < 10) {
            lowStockBooksAfterEvent.push(bookAfterDeduct);
          }
        }
      }
      // Store for post-transaction processing (transactions cannot use external I/O)
      author._lowStockBooksAfterEvent = lowStockBooksAfterEvent;
    }, { maxWait: 15000, timeout: 30000 });

    // Fire low-stock alerts after transaction commits (non-blocking)
    if (author._lowStockBooksAfterEvent && author._lowStockBooksAfterEvent.length > 0) {
      for (const b of author._lowStockBooksAfterEvent) {
        fireStockAlert(b.id, b.title, author).catch(() => { });
      }
    }

    // ── Bust all affected caches so both author and admin see fresh data immediately ──
    invalidateCache(`author:events:${req.user.email}`);       // author events tab
    invalidateCache(`author:dashboard:${req.user.email}`);    // author dashboard
    invalidateCache('admin:dashboard-stats');                  // admin pending count badge
    // ── Send Confirmation Email to Author ──
    try {
      const bookIds = booksToLink.map(b => parseInt(b.bookId));
      let booksListHtml = '<p>No books listed (Registration only).</p>';

      if (bookIds.length > 0) {
        const listedBooksData = await prisma.book.findMany({
          where: { id: { in: bookIds } }
        });

        booksListHtml = '<ul style="padding-left: 20px; line-height: 1.6;">';
        booksToLink.forEach(b => {
          const bookDb = listedBooksData.find(db => db.id === parseInt(b.bookId));
          if (bookDb) {
            booksListHtml += `<li><strong>${bookDb.title}</strong> &mdash; ${b.stock} copies</li>`;
          }
        });
        booksListHtml += '</ul>';
      }

      const emailHtml = emailWrap(
        `Event Registration Received`,
        `<p>Dear ${author.name},</p>
         <p>We have successfully received your registration request for the event <strong>${event.name}</strong>.</p>
         <p>Below is the list of books and quantities you have requested to list for this event:</p>
         ${booksListHtml}
         <p>Your registration is currently pending approval. We will notify you as soon as the administration reviews and approves it.</p>
         <p>Thank you,<br/>Pune Authors' Association</p>`
      );

      sendNotificationEmail(author.email, `Registration Received: ${event.name}`, emailHtml).catch(e => console.error('Failed to send opt-in email:', e));

      const adminHtml = emailWrap(
        `New Event Registration Pending`,
        `<p>Author <strong>${author.name}</strong> (${author.email}) has requested to register for the event <strong>${event.name}</strong>.</p>
         <p>Below is the list of books and quantities they have requested to list:</p>
         ${booksListHtml}
         <p>Please review this registration in the admin dashboard.</p>`
      );
      try {
        const { getAdminEmails } = require('../utils/email');
        if (typeof getAdminEmails === 'function') {
          sendNotificationEmail(getAdminEmails(), `New Registration Pending: ${event.name} - ${author.name}`, adminHtml).catch(e => console.error('Failed to send admin opt-in email:', e));
        }
      } catch (err) {
        console.error('Failed to load admin emails:', err);
      }
    } catch (emailErr) {
      console.error('Error sending opt-in email:', emailErr);
    }

    res.json({ success: true });
  } catch (error) {
    console.error(error);
    if (error.message.includes('Insufficient stock') || error.message.includes('Listed quantity') || error.message.includes('Book not found')) {
      return res.status(400).json({ error: error.message });
    }
    res.status(500).json({ error: 'Failed to opt in', details: error.message, stack: error.stack });
  }
});

router.post('/api/author/events/:eventId/opt-out', verifyToken, async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    await prisma.eventAuthor.updateMany({
      where: { eventId, authorId: author.id },
      data: { optInStatus: 'Declined' }
    });

    invalidateCache(`author:events:${req.user.email}`);
    invalidateCache(`author:dashboard:${req.user.email}`);
    invalidateCache('admin:dashboard-stats');
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to decline invite' });
  }
});




// PUBLIC EVENTS ENDPOINT
router.get('/api/public/events', async (req, res) => {
  try {
    await autoUpdatePastEvents();
    const events = await prisma.event.findMany({
      include: {
        galleryEvent: { include: { images: true } },
        eventBooks: true,
        _count: {
          select: {
            eventBooks: true,
            eventAuthors: { where: { optInStatus: 'Registered' } }
          }
        }
      },
      orderBy: { id: 'desc' }
    });
    const processed = events.map(e => (e.status === 'Upcoming' && isEventLiveToday(e)) ? { ...e, status: 'Live' } : e);
    res.json(processed);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch public events', detail: error.message, stack: error.stack });
  }
});

// GET PUBLIC EVENT CATALOGUE
router.get('/api/events/:eventId/catalogue', async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    const event = await prisma.event.findUnique({
      where: { id: eventId },
      include: { galleryEvent: true }
    });

    const listedBooks = await prisma.eventBook.findMany({
      where: { eventId, isArchived: false },
      include: {
        book: true,
        author: { select: { name: true, bio: true, photoUrl: true } }
      }
    });

    res.json({ event, catalogue: listedBooks });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch catalogue' });
  }
});

// Payment endpoints for post-approval
router.post('/api/author/events/:eventId/pay', verifyToken, upload.single('paymentScreenshot'), async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!req.file) return res.status(400).json({ error: 'Payment screenshot is required.' });

    const paymentScreenshot = `/uploads/${req.file.filename}`;
    const transactionId = req.body.transactionId || null;
    if (!transactionId) return res.status(400).json({ error: 'Transaction ID / UTR is required.' });

    const existingRecord = await prisma.eventAuthor.findFirst({ where: { eventId, authorId: author.id } });
    if (!existingRecord) return res.status(404).json({ error: 'Registration not found' });

    await prisma.eventAuthor.update({
      where: { id: existingRecord.id },
      data: {
        paymentScreenshot,
        ...(transactionId && { transactionId }),
        paymentStatus: 'Pending Verification'
      }
    });

    res.json({ message: 'Payment submitted successfully.' });
  } catch (err) {
    console.error('Error submitting event payment:', err);
    res.status(500).json({ error: 'Failed to submit payment.' });
  }
});

router.post('/api/author/activities/:activityId/pay', verifyToken, upload.single('paymentScreenshot'), async (req, res) => {
  try {
    const activityId = parseInt(req.params.activityId);
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!req.file) return res.status(400).json({ error: 'Payment screenshot is required.' });

    const paymentScreenshot = `/uploads/${req.file.filename}`;
    const transactionId = req.body.transactionId || null;
    if (!transactionId) return res.status(400).json({ error: 'Transaction ID / UTR is required.' });

    const existingRecord = await prisma.eventRegistration.findFirst({ where: { activityId, authorId: author.id } });
    if (!existingRecord) return res.status(404).json({ error: 'Registration not found' });

    await prisma.eventRegistration.update({
      where: { id: existingRecord.id },
      data: {
        paymentScreenshot,
        ...(transactionId && { transactionId })
      }
    });

    res.json({ message: 'Payment submitted successfully.' });
  } catch (err) {
    console.error('Error submitting activity payment:', err);
    res.status(500).json({ error: 'Failed to submit payment.' });
  }
});

// --- EVENTS MANAGEMENT (PHASE 1) ---
router.post('/api/admin/events', verifyToken, isAdmin, upload.single('banner'), validate(eventSchema), async (req, res) => {
  try {
    const { name, location, date, dateType, tentativeDate, duration, startTime, endTime, eventType, category, registrationFee, feeType, description, livePosEnabled, notifyAllAuthors } = req.body;

    const existingEvent = await prisma.event.findFirst({
      where: { name, location, date }
    });
    if (existingEvent) {
      return res.status(400).json({ error: 'An event with the same name, location, and date already exists.' });
    }

    let bannerUrl = null;
    if (req.file) {
      bannerUrl = `/uploads/${req.file.filename}`;
    }

    let exemptAuthorIds = [];
    if (req.body.exemptAuthorIds) {
      try {
        exemptAuthorIds = typeof req.body.exemptAuthorIds === 'string' ? JSON.parse(req.body.exemptAuthorIds) : req.body.exemptAuthorIds;
      } catch (e) {
        exemptAuthorIds = [];
      }
    }
    if (!Array.isArray(exemptAuthorIds)) exemptAuthorIds = [];
    exemptAuthorIds = exemptAuthorIds.map(id => parseInt(id)).filter(id => !isNaN(id));

    const event = await prisma.event.create({
      data: {
        name,
        location,
        date,
        dateType: dateType || 'exact',
        tentativeDate: tentativeDate || (dateType === 'tentative' ? date : null),
        duration,
        startTime: startTime || null,
        endTime: endTime || null,
        description: description || null,
        bannerUrl,
        status: req.body.status || (dateType === 'exact' && new Date(date) < new Date() ? 'Past' : 'Upcoming'),
        broadcastStatus: 'Published',
        eventType: eventType || 'Book Fair',
        category: category || null,
        registrationFee: registrationFee ? parseFloat(registrationFee) : 0,
        feeType: feeType || 'Per Author',
        exemptAuthorIds: exemptAuthorIds.length > 0 ? exemptAuthorIds : null,
        aggAuthors: req.body.aggAuthors ? parseInt(req.body.aggAuthors) : null,
        aggTitles: req.body.aggTitles ? parseInt(req.body.aggTitles) : null,
        aggSent: req.body.aggSent ? parseInt(req.body.aggSent) : null,
        aggSold: req.body.aggSold ? parseInt(req.body.aggSold) : null,
        aggRevenue: req.body.aggRevenue ? parseFloat(req.body.aggRevenue) : null,
        aggEligibleAuthors: req.body.aggEligibleAuthors ? parseInt(req.body.aggEligibleAuthors) : null,
        livePosEnabled: livePosEnabled === 'true' || livePosEnabled === true
      }
    });

    const exemptSet = new Set(exemptAuthorIds);
    const activeAuthors = await prisma.author.findMany({
      where: {
        status: { in: ['Active', 'Approved'] },
        isArchived: false
      }
    });
    const eventAuthorsData = activeAuthors.map(a => {
      const isExempt = exemptSet.has(a.id);
      return {
        eventId: event.id,
        authorId: a.id,
        optInStatus: 'Pending',
        isFeeExempt: isExempt,
        paymentStatus: isExempt ? 'Paid' : 'Unpaid'
      };
    });
    await prisma.eventAuthor.createMany({ data: eventAuthorsData, skipDuplicates: true });

    if (notifyAllAuthors !== 'false') {
      const subject = `New Event Announced: ${event.name}`;
      let bannerHtml = '';
      if (bannerUrl) {
        bannerHtml = `<div style="text-align: center; margin-bottom: 20px;">
           <img src="${process.env.VITE_API_URL || 'https://pune-authors-app.vercel.app'}${bannerUrl}" alt="Event Banner" style="max-width: 100%; border-radius: 8px; box-shadow: 0 4px 6px rgba(0,0,0,0.1);" />
         </div>`;
      }

      // Async email sending loop so we don't block the response
      (async () => {
        for (const author of activeAuthors) {
          const isAuthorExempt = exemptSet.has(author.id);
          const feeText = isAuthorExempt
            ? '<p style="margin: 8px 0; font-size: 15px;"><strong>💰 Registration:</strong> <span style="color: #16a34a; font-weight: bold;">Free (Fee Waived by Admin)</span></p>'
            : (event.registrationFee > 0
              ? `<p style="margin: 8px 0; font-size: 15px;"><strong>💰 Registration Fee:</strong> ₹${event.registrationFee} ${event.feeType === 'Per Title' ? 'per title' : ''}</p>`
              : '<p style="margin: 8px 0; font-size: 15px;"><strong>💰 Registration:</strong> Free</p>');

          const content = `
            ${bannerHtml}
            <h2 style="color: #1e3a8a; margin-bottom: 15px;">${event.name}</h2>
            
            <div style="background-color: #f8fafc; border-left: 4px solid #3b82f6; padding: 15px 20px; border-radius: 4px; margin-bottom: 25px; color: #4b5563; font-size: 15px; font-style: italic; line-height: 1.5;">
              ${event.description ? event.description.replace(/\\n/g, '<br>') : 'Join us for our upcoming event! Click the link below to view more details and register.'}
            </div>
            
            <div style="background-color: #f3f4f6; padding: 20px; border-radius: 8px; margin-bottom: 25px;">
              <h3 style="margin-top: 0; color: #1f2937; font-size: 16px; border-bottom: 1px solid #e5e7eb; padding-bottom: 10px; margin-bottom: 15px;">Event Quick Facts</h3>
              <p style="margin: 8px 0; font-size: 15px;"><strong>📅 Date:</strong> ${new Date(event.date || event.startDate).toLocaleDateString('en-IN', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</p>
              <p style="margin: 8px 0; font-size: 15px;"><strong>📍 Location:</strong> ${event.location || event.venue || 'TBA'}</p>
              ${feeText}
            </div>
            
            <div style="text-align: center; margin-top: 35px; margin-bottom: 15px;">
              <a href="https://puneauthorsassociation.com/dashboard/events" style="background-color: #dc2626; color: white; padding: 14px 28px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px; display: inline-block; text-transform: uppercase; letter-spacing: 1px; box-shadow: 0 4px 6px rgba(220, 38, 38, 0.2);">Register Now</a>
            </div>
            <p style="text-align: center; font-size: 13px; color: #6b7280; margin-top: 15px;">
              You can also access the registration page from the "Events Ecosystem" tab in your Author Portal.
            </p>
          `;

          try {
            await sendNotificationEmail(author.email, subject, emailWrap(subject, content));
            await new Promise(resolve => setTimeout(resolve, 200)); // Rate limit: ~5 emails per sec
          } catch (e) {
            console.error('Failed to notify author:', author.email, e);
          }
        }
      })();
    }

    res.status(201).json(event);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to create event' });
  }
});

router.post('/api/admin/events/:eventId/publish-all', verifyToken, isAdmin, async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    await prisma.event.update({
      where: { id: eventId },
      data: { broadcastStatus: 'Published' }
    });

    // Also publish any drafts
    const drafts = await prisma.eventAuthor.findMany({ where: { eventId, optInStatus: { endsWith: '-Draft' } } });
    for (const d of drafts) {
      await prisma.eventAuthor.update({
        where: { id: d.id },
        data: { optInStatus: d.optInStatus.replace('-Draft', '') }
      });
    }

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/admin/events/:eventId/unpublish', verifyToken, isAdmin, async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    await prisma.event.update({
      where: { id: eventId },
      data: { broadcastStatus: 'Draft' }
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/admin/events/:eventId/author/:authorId/publish', async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    const authorId = parseInt(req.params.authorId);
    const { booksData, registrationStatus, paymentStatus, amountPaid, useGlobalOverride, globalSold, globalRevenue, isDraft, manualDailySales } = req.body;

    // Remove transaction wrapper to prevent timeouts
    const tx = prisma;
    // Upsert EventAuthor to update status
    const existingAuthor = await tx.eventAuthor.findFirst({ where: { eventId, authorId } });
    const allowedStatuses = ['Registered', 'Approved', 'Pending Approval', 'Pending', 'Declined', 'Rejected'];
    let statusValue = allowedStatuses.includes(registrationStatus) ? registrationStatus :
      (registrationStatus === 'Participated' ? 'Registered' : 'Declined');
    // Draft logic removed
    const manualSold = useGlobalOverride ? parseInt(globalSold) || 0 : null;
    const manualRevenue = useGlobalOverride ? parseFloat(globalRevenue) || 0 : null;

    if (existingAuthor) {
      await tx.eventAuthor.update({
        where: { id: existingAuthor.id },
        data: { optInStatus: statusValue, manualTotalSold: manualSold, manualTotalRevenue: manualRevenue, paymentStatus: paymentStatus || null, amountPaid: amountPaid ? parseFloat(amountPaid) : null, manualDailySales: manualDailySales || null }
      });
    } else {
      await tx.eventAuthor.create({
        data: { eventId, authorId, optInStatus: statusValue, manualTotalSold: manualSold, manualTotalRevenue: manualRevenue, paymentStatus: paymentStatus || null, amountPaid: amountPaid ? parseFloat(amountPaid) : null, manualDailySales: manualDailySales || null }
      });
    }

    const oldStatus = existingAuthor ? existingAuthor.optInStatus : null;
    if (statusValue === 'Approved' && oldStatus !== 'Approved') {
      sendEventApprovalOrReminderEmail(eventId, authorId, false).catch(e => console.error('Failed to send approve email:', e));
    }

    if (true) {
      const currentEvt = await tx.event.findUnique({ where: { id: eventId } });
      if (currentEvt && currentEvt.broadcastStatus === 'Draft') {
        await tx.event.update({ where: { id: eventId }, data: { broadcastStatus: 'Published' } });
      }
    }

    if (!useGlobalOverride && booksData) {
      for (const b of booksData) {
        const listed = parseInt(b.listedStock) || 0;
        let sold = parseInt(b.soldStock) || 0;
        const bId = parseInt(b.bookId);

        const existingEb = await tx.eventBook.findFirst({ where: { eventId, authorId, bookId: bId } });

        if (!b.isSelected) {
          if (existingEb) {
            await tx.eventBook.delete({ where: { id: existingEb.id } });
          }
          continue;
        }

        // Protect POS sales: Admin manual save should never blindly wipe out real POS transactions
        const actualSold = Math.max(existingEb ? existingEb.soldStock : 0, sold);
        let returned = existingEb ? existingEb.returnedStock : 0;

        // Auto-settlement logic: Once the event is published (not draft), automatically return unsold stock!
        if (listed > 0) {
          const targetReturned = Math.max(0, listed - actualSold);
          const difference = targetReturned - returned;

          if (difference !== 0) {
            await tx.book.update({
              where: { id: bId },
              data: { stock: { increment: difference } }
            });
            returned = targetReturned;
          }
        }

        if (existingEb) {
          await tx.eventBook.update({
            where: { id: existingEb.id },
            data: {
              listedStock: listed,
              soldStock: actualSold,
              returnedStock: returned,
              overrideMrp: b.overrideMrp ? parseFloat(b.overrideMrp) : null,
              manualDailySales: b.manualDailySales || existingEb.manualDailySales
            }
          });
        } else if (b.isSelected || listed > 0 || actualSold > 0) {
          await tx.eventBook.create({
            data: {
              eventId,
              authorId,
              bookId: bId,
              listedStock: listed,
              soldStock: actualSold,
              returnedStock: returned,
              overrideMrp: b.overrideMrp ? parseFloat(b.overrideMrp) : null,
              manualDailySales: b.manualDailySales || null
            }
          });
        }
      }
    }

    // Notify the author
    const author = await tx.author.findUnique({ where: { id: authorId } });
    const event = await tx.event.findUnique({ where: { id: eventId } });

    if (author && event) {
      const subject = `Sales Data Published: ${event.name}`;
      const content = `<p>Dear ${author.name},</p>
        <p>Your sales and revenue data for the event <strong>${event.name}</strong> has been updated and published to your Author Dashboard.</p>
        <p>Please log in to your dashboard to view the performance breakdown and settlement details.</p>`;

      // Use sendNotificationEmail without await so it doesn't block the response
      if (true) {
        sendNotificationEmail(author.email, subject, emailWrap(subject, content)).catch(e => console.error('Email failed:', e));
      }

      await tx.notification.create({
        data: {
          message: `Your sales data for the event "${event.name}" has been published.`,
          target: author.email
        }
      });
    }

    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message, stack: err.stack, details: 'Failed to publish author data' });
  }
});

router.get('/api/admin/proposed-events', verifyToken, isAdmin, async (req, res) => {
  try {
    const inquiries = await prisma.contactInquiry.findMany({
      where: { message: { startsWith: '[EVENT REQUEST]' } },
      orderBy: { createdAt: 'desc' }
    });
    const proposed = inquiries.map(inq => {
      const extract = (key) => {
        const line = inq.message.split('\\n').find(l => l.startsWith(key + ':'));
        return line ? line.replace(key + ':', '').trim() : '';
      };
      return {
        id: `proposed_${inq.id}`,
        isProposed: true,
        name: extract('Organisation') || extract('Proposer') || 'Proposed Event',
        eventType: 'Proposed Event',
        date: extract('Date') || inq.createdAt.toISOString().split('T')[0],
        registrationFee: 0,
        status: 'Proposed',
        livePosEnabled: false,
        _count: { eventAuthors: 0 },
        eventAuthors: [],
        description: extract('Description') || inq.message,
        location: extract('Location') || 'N/A'
      };
    });
    res.json(proposed);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch proposed events' });
  }
});

router.get('/api/admin/events', verifyToken, isAdmin, async (req, res) => {
  try {
    await autoUpdatePastEvents();
    const events = await prisma.event.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        _count: { select: { eventAuthors: { where: { optInStatus: { notIn: ['Pending', 'Declined', 'Rejected'] } } }, eventBooks: { where: { isArchived: false } } } },
        eventAuthors: { select: { optInStatus: true, manualTotalSold: true, manualTotalRevenue: true } },
        eventBooks: { where: { isArchived: false }, select: { bookId: true, listedStock: true, soldStock: true, overrideMrp: true, book: { select: { mrp: true } } } },
        posOrders: {
          where: { paymentStatus: 'CONFIRMED' },
          include: { items: { select: { bookId: true, quantity: true, price: true } } }
        },
        galleryEvent: { include: { images: true } }
      }
    });
    const processed = events.map(e => {
      const { sold: computedSold, revenue: computedRevenue, posSold, posRev } = computeEventRevenueAndSold(e);
      const isLive = (e.status === 'Upcoming' && isEventLiveToday(e));
      // Strip posOrders from payload to save bandwidth, just send the totals
      const { posOrders, ...rest } = e;
      return {
        ...rest,
        status: isLive ? 'Live' : e.status,
        livePosSold: posSold,
        livePosRevenue: posRev,
        computedSold,
        computedRevenue
      };
    });
    res.json(processed);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch events' });
  }
});

router.put('/api/admin/events/:id', verifyToken, isAdmin, upload.single('banner'), async (req, res) => {
  try {
    const eventId = parseInt(req.params.id);
    const existingEvent = await prisma.event.findUnique({ where: { id: eventId } });
    const { name, location, date, dateType, tentativeDate, duration, startTime, endTime, status, eventType, category, registrationFee, feeType, description, livePosEnabled, aggAuthors, aggTitles, aggSent, aggSold, aggRevenue, aggEligibleAuthors } = req.body;

    let updateData = { name, location, date, duration, status };
    if (dateType !== undefined) updateData.dateType = dateType;
    if (tentativeDate !== undefined) updateData.tentativeDate = tentativeDate;
    if (startTime !== undefined) updateData.startTime = startTime || null;
    if (endTime !== undefined) updateData.endTime = endTime || null;
    if (description !== undefined) updateData.description = description;
    if (eventType !== undefined) updateData.eventType = eventType;
    if (category !== undefined) updateData.category = category;
    if (registrationFee !== undefined) updateData.registrationFee = parseFloat(registrationFee);
    if (feeType !== undefined) updateData.feeType = feeType;
    if (livePosEnabled !== undefined) updateData.livePosEnabled = livePosEnabled === 'true' || livePosEnabled === true;
    if (aggAuthors !== undefined) updateData.aggAuthors = aggAuthors === "" ? null : (parseInt(aggAuthors) || 0);
    if (aggTitles !== undefined) updateData.aggTitles = aggTitles === "" ? null : (parseInt(aggTitles) || 0);
    if (aggSent !== undefined) updateData.aggSent = aggSent === "" ? null : (parseInt(aggSent) || 0);
    if (aggSold !== undefined) updateData.aggSold = aggSold === "" ? null : (parseInt(aggSold) || 0);
    if (aggRevenue !== undefined) updateData.aggRevenue = aggRevenue === "" ? null : (parseFloat(aggRevenue) || 0);
    if (aggEligibleAuthors !== undefined) updateData.aggEligibleAuthors = aggEligibleAuthors === "" ? null : (parseInt(aggEligibleAuthors) || 0);

    if (req.file) {
      updateData.bannerUrl = `/uploads/${req.file.filename}`;
    }

    if (req.body.exemptAuthorIds !== undefined) {
      let exemptAuthorIds = [];
      try {
        exemptAuthorIds = typeof req.body.exemptAuthorIds === 'string' ? JSON.parse(req.body.exemptAuthorIds) : req.body.exemptAuthorIds;
      } catch (e) {
        exemptAuthorIds = [];
      }
      if (Array.isArray(exemptAuthorIds)) {
        exemptAuthorIds = exemptAuthorIds.map(id => parseInt(id)).filter(id => !isNaN(id));
        updateData.exemptAuthorIds = exemptAuthorIds.length > 0 ? exemptAuthorIds : null;

        const exemptSet = new Set(exemptAuthorIds);
        const existingEAs = await prisma.eventAuthor.findMany({ where: { eventId } });
        for (const ea of existingEAs) {
          const isExempt = exemptSet.has(ea.authorId);
          if (ea.isFeeExempt !== isExempt) {
            await prisma.eventAuthor.update({
              where: { id: ea.id },
              data: {
                isFeeExempt: isExempt,
                ...(isExempt && (ea.paymentStatus === 'Unpaid' || !ea.paymentStatus) ? { paymentStatus: 'Paid' } : {})
              }
            });
          }
        }
      }
    }

    const event = await prisma.event.update({
      where: { id: eventId },
      data: updateData
    });

    if (existingEvent && status && status !== existingEvent.status) {
      await notifyAuthorOfEventProposalDecision(existingEvent, status);
    }

    invalidateCache('admin:dashboard-stats');
    invalidateCache('author:group-analytics');

    res.json(event);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to update event' });
  }
});

router.delete('/api/admin/events/:id/banner', verifyToken, isAdmin, async (req, res) => {
  try {
    const event = await prisma.event.update({
      where: { id: parseInt(req.params.id) },
      data: { bannerUrl: null }
    });
    res.json(event);
  } catch (error) {
    console.error('Delete event banner error:', error);
    res.status(500).json({ error: 'Failed to delete event banner' });
  }
});

router.get('/api/admin/events/:id/report', verifyToken, isAdmin, async (req, res) => {
  try {
    const eventId = parseInt(req.params.id);
    const event = await prisma.event.findUnique({ where: { id: eventId } });
    if (!event) return res.status(404).json({ error: 'Event not found' });

    const eventBooks = await prisma.eventBook.findMany({
      where: { eventId, isArchived: false, listedStock: { gt: 0 } },
      include: { author: true, book: true }
    });

    const eventAuthors = await prisma.eventAuthor.findMany({
      where: { eventId },
      include: { author: true }
    });

    const posOrders = await prisma.posOrder.findMany({
      where: { eventId, paymentStatus: 'CONFIRMED' },
      include: { items: true }
    });

    const uniqueDates = Array.from(new Set(posOrders.map(o => new Date(o.createdAt).toDateString()))).sort((a, b) => new Date(a).getTime() - new Date(b).getTime());

    const authorsData = [];
    let totalRevenue = 0;
    let totalBooksSold = 0;
    let totalBooksListed = 0;
    const categorySales = {};

    for (const ea of eventAuthors) {
      if (['Pending', 'Declined', 'Rejected'].includes(ea.optInStatus)) continue;

      const authorBooks = eventBooks.filter(eb => eb.authorId === ea.authorId);
      if (authorBooks.length === 0 && ea.optInStatus !== 'Registered') continue;

      let authorRevenue = 0;
      let authorSold = 0;
      let authorListed = 0;

      const booksList = authorBooks.map(eb => {
        const mrp = parseFloat(eb.book.mrp) || 0;
        const sold = eb.soldStock || 0;
        const revenue = mrp * sold;

        authorRevenue += revenue;
        authorSold += sold;
        authorListed += eb.listedStock;

        const cat = eb.book.genre || eb.book.category || 'Uncategorized';
        if (!categorySales[cat]) categorySales[cat] = { revenue: 0, sold: 0 };
        categorySales[cat].revenue += revenue;
        categorySales[cat].sold += sold;

        const bookPosItems = posOrders.flatMap(o =>
          o.items.filter(i => i.bookId === eb.bookId).map(i => ({ date: new Date(o.createdAt).toDateString(), qty: i.quantity }))
        );
        const dayWiseSales = {};
        uniqueDates.forEach(d => dayWiseSales[d] = 0);
        bookPosItems.forEach(i => dayWiseSales[i.date] += i.qty);

        return {
          id: eb.id,
          title: eb.book.title,
          category: cat,
          mrp,
          listedStock: eb.listedStock,
          soldStock: sold,
          dayWiseSales,
          availableStock: eb.listedStock - sold,
          returnedStock: eb.returnedStock,
          revenue
        };
      });

      totalRevenue += authorRevenue;
      totalBooksSold += authorSold;
      totalBooksListed += authorListed;

      const expectedFee = event.feeType === 'Per Title' ? authorBooks.length * event.registrationFee : event.registrationFee;

      authorsData.push({
        id: ea.authorId,
        name: ea.author.name,
        email: ea.author.email,
        phone: ea.author.phone,
        optInStatus: ea.optInStatus,
        paymentScreenshot: ea.paymentScreenshot,
        transactionId: ea.transactionId,
        amountPaid: ea.amountPaid,
        expectedFee,
        totalRevenue: authorRevenue,
        totalSold: authorSold,
        totalListed: authorListed,
        manualTotalSold: ea.manualTotalSold,
        manualTotalRevenue: ea.manualTotalRevenue,
        books: booksList
      });
    }

    res.json({
      status: 'live',
      overallStats: {
        totalRevenue,
        totalBooksSold,
        totalBooksListed,
        totalAuthorsRegistered: authorsData.length
      },
      categorySales,
      uniqueDates,
      authors: authorsData
    });

  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to generate report' });
  }
});

router.get('/api/admin/events/export', verifyToken, isAdmin, async (req, res) => {
  try {
    const rawEvents = await prisma.event.findMany({
      include: {
        eventAuthors: true,
        posOrders: {
          where: { paymentStatus: 'CONFIRMED' },
          include: { items: true }
        }
      }
    });

    const events = rawEvents.sort((a, b) => {
      let da = new Date(a.date).getTime();
      let db = new Date(b.date).getTime();
      if (isNaN(da)) da = new Date(a.createdAt).getTime();
      if (isNaN(db)) db = new Date(b.createdAt).getTime();
      return da - db;
    });

    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Events & Stalls');

    worksheet.columns = [
      { key: 'sno', width: 6 },
      { key: 'name', width: 35 },
      { key: 'format', width: 20 },
      { key: 'category', width: 25 },
      { key: 'address', width: 25 },
      { key: 'month', width: 15 },
      { key: 'year', width: 10 },
      { key: 'duration', width: 15 },
      { key: 'authors', width: 15 },
      { key: 'sold', width: 15 },
      { key: 'yearWise', width: 15 }
    ];

    worksheet.mergeCells('A1:K1');
    const titleCell = worksheet.getCell('A1');
    titleCell.value = 'LIST OF LITERARY EVENT/STALL ORGANISED AND PARTICIPATION IN BOOK FAIR, SINCE INCEPTION OF THIS GROUP';
    titleCell.font = { bold: true, size: 12 };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF00FFFF' } }; // Cyan
    titleCell.border = { top: { style: 'medium' }, left: { style: 'medium' }, right: { style: 'medium' }, bottom: { style: 'medium' } };

    const headerRow = worksheet.addRow({
      sno: 'S.No',
      name: 'Society/Institution Name',
      format: 'Format',
      category: 'Category',
      address: 'Address',
      month: 'Month Organised',
      year: 'Year',
      duration: 'Duration of Event',
      authors: 'No of Authors Participated',
      sold: 'No of Books Sold',
      yearWise: 'Year Wise'
    });

    headerRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FF000000' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } }; // Yellow
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
    });

    const yearTotals = {};
    const rowsData = [];

    events.forEach((evt, idx) => {
      const numAuthors = evt.eventAuthors.length;
      let booksSold = evt.aggSold != null
        ? evt.aggSold
        : ((evt.eventBooks?.reduce((s, eb) => s + (eb.soldStock || 0), 0) || 0) ||
           (evt.eventAuthors?.reduce((s, ea) => s + (ea.manualTotalSold || 0), 0) || 0) ||
           (evt.posOrders?.reduce((s, o) => s + (o.items?.reduce((is, it) => is + (it.quantity || 0), 0) || 0), 0) || 0));

      let year = new Date().getFullYear();
      let monthStr = '';
      if (evt.date) {
        const d = new Date(evt.date);
        if (!isNaN(d.getFullYear())) {
          year = d.getFullYear();
          monthStr = d.toLocaleString('en-US', { month: 'short' });
        }
      }

      let format = 'Stall';
      let category = evt.eventType || 'Other';
      const categoryMatch = evt.name ? evt.name.toLowerCase() : '';
      const typeMatch = evt.eventType ? evt.eventType.toLowerCase() : '';
      const combinedMatch = categoryMatch + ' ' + typeMatch;

      if (combinedMatch.includes('housing') || combinedMatch.includes('society') || combinedMatch.includes('estate') || combinedMatch.includes('vihar') || combinedMatch.includes('area') || combinedMatch.includes('phase')) {
        format = 'Meet the Authors';
        category = 'Housing Society';
      } else if (combinedMatch.includes('corporate') || combinedMatch.includes('tata') || combinedMatch.includes('systems') || combinedMatch.includes('hcl') || combinedMatch.includes('deloitte')) {
        format = 'Meet the Authors';
        category = 'Corporate Office';
      } else if (combinedMatch.includes('college') || combinedMatch.includes('university') || combinedMatch.includes('afmc') || combinedMatch.includes('command')) {
        format = 'Meet the Authors';
        category = 'College';
      } else if (combinedMatch.includes('book fair')) {
        format = 'Stall';
        category = 'Book Fair';
      } else if (combinedMatch.includes('fair') || combinedMatch.includes('mela')) {
        format = 'Stall';
        category = 'Fair';
      }

      if (!yearTotals[year]) yearTotals[year] = 0;
      yearTotals[year] += booksSold;

      rowsData.push({
        sno: idx + 1,
        name: evt.name,
        format,
        category,
        address: evt.location || '',
        month: monthStr,
        year: year,
        duration: evt.duration || '',
        authors: numAuthors,
        sold: booksSold,
        originalYear: year
      });
    });

    rowsData.forEach(row => {
      row.yearWise = yearTotals[row.originalYear];
      const addedRow = worksheet.addRow(row);

      addedRow.eachCell((cell) => {
        cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
      });

      // Category color
      let catColor = 'FFFFFFFF';
      const catLower = row.category.toLowerCase();
      if (catLower.includes('housing') || catLower.includes('college')) catColor = 'FFF4C2C2'; // Peach
      else if (catLower.includes('corporate') || catLower.includes('university')) catColor = 'FFFFFF00'; // Yellow
      else if (catLower.includes('book fair')) catColor = 'FF00FF00'; // Green
      else if (catLower.includes('fair')) catColor = 'FF90EE90'; // Light Green

      addedRow.getCell('category').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: catColor } };

      // Format color
      let formatColor = 'FFFFFFFF';
      if (row.format === 'Meet the Authors') formatColor = 'FFB0C4DE'; // Light Blue-Grey
      else if (row.format === 'Stall') formatColor = 'FF98FB98'; // Pale Green
      addedRow.getCell('format').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: formatColor } };

      // Year color
      let yearColor = 'FFFFFFFF';
      if (row.year === 2025) yearColor = 'FF00FFFF'; // Cyan
      else if (row.year === 2026) yearColor = 'FFFFE4B5'; // Moccasin
      addedRow.getCell('year').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: yearColor } };

      // Year Wise background
      addedRow.getCell('yearWise').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF87CEEB' } }; // Sky Blue

      // Center-align columns
      addedRow.getCell('sno').alignment = { horizontal: 'center' };
      addedRow.getCell('month').alignment = { horizontal: 'center' };
      addedRow.getCell('year').alignment = { horizontal: 'center' };
      addedRow.getCell('duration').alignment = { horizontal: 'center' };
      addedRow.getCell('authors').alignment = { horizontal: 'center' };
      addedRow.getCell('sold').alignment = { horizontal: 'center' };
      addedRow.getCell('yearWise').alignment = { horizontal: 'center', vertical: 'middle' };
    });

    // Merge Year Wise cells
    let currentYear = null;
    let startRow = 3;
    for (let i = 0; i < rowsData.length; i++) {
      const row = rowsData[i];
      const rowNum = i + 3;
      if (currentYear !== row.year) {
        if (currentYear !== null && startRow < rowNum - 1) {
          worksheet.mergeCells(`K${startRow}:K${rowNum - 1}`);
        }
        currentYear = row.year;
        startRow = rowNum;
      }
    }
    if (currentYear !== null && startRow < rowsData.length + 2) {
      worksheet.mergeCells(`K${startRow}:K${rowsData.length + 2}`);
    }

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename=Events_Export.xlsx');

    await workbook.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error('Export Events Error:', error);
    res.status(500).json({ error: 'Failed to generate Excel export' });
  }
});

router.post('/api/admin/events/:id/notify-settlement', verifyToken, isAdmin, async (req, res) => {
  res.json({ message: 'Notification emails sent to pending authors!' });
});

router.put('/api/author/events/:id/settle', verifyToken, async (req, res) => {
  try {
    const eventId = parseInt(req.params.id);
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(404).json({ error: 'Author not found' });
    const authorId = author.id;
    const { settlements } = req.body; // Array of { eventBookId, soldStock, returnedStock }

    await prisma.$transaction(async (tx) => {
      for (const settlement of settlements) {
        console.log('Processing settlement:', settlement);
        const eb = await tx.eventBook.findUnique({ where: { id: settlement.eventBookId }, include: { book: true } });
        console.log('Found EventBook:', !!eb, 'author match:', eb?.authorId === authorId, 'event match:', eb?.eventId === eventId);
        if (eb && eb.authorId === authorId && eb.eventId === eventId) {
          // Verify they haven't already settled this book
          console.log('Stock Check. listed:', eb.listedStock, 'sold:', eb.soldStock, 'returned:', eb.returnedStock);
          if (eb.listedStock !== eb.soldStock + eb.returnedStock) {
            await tx.eventBook.update({
              where: { id: eb.id },
              data: { soldStock: settlement.soldStock, returnedStock: settlement.returnedStock }
            });
            // Add returned stock back to inventory safely using atomic increment
            await tx.book.update({
              where: { id: eb.bookId },
              data: { stock: { increment: settlement.returnedStock } }
            });
          }
        }
      }
    });
    res.json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to submit settlement' });
  }
});

// Delete (Archive) Event
router.delete('/api/admin/events/:id', verifyToken, isAdmin, async (req, res) => {
  try {
    const eventId = parseInt(req.params.id);
    const { hard } = req.query;
    if (hard === 'true') {
      await prisma.event.delete({ where: { id: eventId } });
      invalidateCache('admin:dashboard-stats');
      invalidateCache('author:group-analytics');
      return res.json({ success: true, message: 'Event permanently deleted' });
    } else {
      await prisma.event.update({ where: { id: eventId }, data: { isArchived: true } });
      invalidateCache('admin:dashboard-stats');
      invalidateCache('author:group-analytics');
      return res.json({ success: true, message: 'Event archived' });
    }
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to process event deletion' });
  }
});

// Restore Event
router.put('/api/admin/events/:id/restore', verifyToken, isAdmin, async (req, res) => {
  try {
    const eventId = parseInt(req.params.id);
    await prisma.event.update({ where: { id: eventId }, data: { isArchived: false } });
    invalidateCache('admin:dashboard-stats');
    invalidateCache('author:group-analytics');
    res.json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to restore event' });
  }
});

router.post('/api/admin/events/:id/broadcast', verifyToken, isAdmin, async (req, res) => {
  try {
    const eventId = parseInt(req.params.id);
    const { target } = req.body; // 'Authors' or 'Customers'

    if (target === 'Authors') {
      const event = await prisma.event.findUnique({ where: { id: eventId } });

      await prisma.event.update({
        where: { id: eventId },
        data: { broadcastStatus: 'AuthorsOnly' }
      });

      const activeAuthors = await prisma.author.findMany({
        where: { status: { in: ['Active', 'Approved'] }, isArchived: false },
        select: { id: true, email: true, name: true }
      });
      const eventAuthorsData = activeAuthors.map(a => ({ eventId, authorId: a.id, optInStatus: 'Pending' }));
      await prisma.eventAuthor.createMany({ data: eventAuthorsData, skipDuplicates: true });

      // Send emails asynchronously to authors
      (async () => {
        try {
          const emailSubject = `New Event Announcement: ${event ? event.name : "PAA Event"}`;
          const emailContent = emailWrap(
            "New Event Broadcast",
            `<p>Hello,</p>
             <p>A new event announcement has been broadcasted by Admin:</p>
             <div style="padding: 15px; background: #f8fafc; border-left: 4px solid #3b82f6; margin: 15px 0; font-size: 15px; color: #1e293b;">
               <strong>${event ? event.name : "New Event"}</strong>
               ${event && event.date ? `<br/><strong>Date:</strong> ${event.date}` : ''}
               ${event && event.venue ? `<br/><strong>Venue:</strong> ${event.venue}` : ''}
               ${event && event.description ? `<br/><p>${event.description}</p>` : ''}
             </div>
             <p>Please log in to your Author Dashboard to view full event details and opt in.</p>`
          );

          for (const author of activeAuthors) {
            if (author.email) {
              await sendNotificationEmail(author.email, emailSubject, emailContent);
              await new Promise(r => setTimeout(r, 100));
            }
          }
        } catch (e) {
          console.error('Failed to send event broadcast emails:', e);
        }
      })();

      res.json({ success: true, message: 'Broadcast sent to authors. Opt-in requests created.' });
    } else if (target === 'Customers') {
      await prisma.event.update({
        where: { id: eventId },
        data: { broadcastStatus: 'CustomersAlso' }
      });
      res.json({ success: true, message: 'Catalogue generated and broadcasted to customers!' });
    } else {
      res.status(400).json({ error: 'Invalid broadcast target' });
    }
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Broadcast failed' });
  }
});




// Notifications
router.get('/api/notifications', async (req, res) => {
  try {
    const notifications = await prisma.notification.findMany({
      orderBy: { createdAt: 'desc' },
      take: 500
    });
    res.json(notifications);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch notifications' });
  }
});

router.post('/api/admin/notifications', verifyToken, isAdmin, upload.single('document'), async (req, res) => {
  try {
    const { message, target } = req.body;
    let documentUrl = null;
    let documentName = null;

    if (req.file) {
      documentUrl = `/uploads/${req.file.filename}`;
      documentName = req.file.originalname;
    }

    const notification = await prisma.notification.create({
      data: {
        message,
        target: target || 'ALL',
        documentUrl,
        documentName
      }
    });

    // Send Emails Asynchronously
    if (target !== 'SILENT_ALL') {
      (async () => {
        try {
          let authorsToEmail = [];
          if (target === 'ALL' || !target) {
            authorsToEmail = await prisma.author.findMany({
              where: { status: { in: ['Active', 'Approved'] }, isArchived: false },
              select: { email: true, name: true }
            });
          } else {
            const rawTargets = Array.isArray(target)
              ? target
              : String(target).split(',').map(t => t.trim()).filter(Boolean);

            const targetCleaned = rawTargets.map(t => String(t).replace(/^@/, '').trim());
            const numericIds = targetCleaned.map(t => parseInt(t)).filter(n => !isNaN(n));

            authorsToEmail = await prisma.author.findMany({
              where: {
                status: { in: ['Active', 'Approved'] },
                isArchived: false,
                OR: [
                  ...(numericIds.length > 0 ? [{ id: { in: numericIds } }] : []),
                  { name: { in: targetCleaned } },
                  { email: { in: targetCleaned } }
                ]
              },
              select: { email: true, name: true }
            });
          }

          const emailSubject = "New Announcement from Admin - Pune Authors' Association";
          const emailContent = emailWrap(
            "New Admin Announcement",
            `<p>Hello,</p>
             <p>A new announcement has been posted on your Author Dashboard:</p>
             <div style="padding: 15px; background: #f8fafc; border-left: 4px solid #3b82f6; margin: 15px 0; font-size: 15px; color: #1e293b;">
               ${message.replace(/\\n/g, '<br/>')}
             </div>
             ${documentUrl ? `<p><strong>Attachment:</strong> <a href="https://puneauthorsassociation.com${documentUrl}" style="color: #3b82f6; text-decoration: underline;">${documentName || 'Download Document'}</a></p>` : ''}
             <p>Please log in to your dashboard to view the full details or take any necessary actions.</p>`
          );

          for (const author of authorsToEmail) {
            if (author.email) {
              await sendNotificationEmail(author.email, emailSubject, emailContent);
              // Small delay to prevent rate limits
              await new Promise(r => setTimeout(r, 100));
            }
          }
        } catch (e) {
          console.error('Failed to send broadcast emails:', e);
        }
      })();
    }

    res.json(notification);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create notification' });
  }
});

// Delete (Archive) Notification
router.delete('/api/admin/notifications/:id', verifyToken, isAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { hard } = req.query;
    if (hard === 'true') {
      await prisma.notification.delete({ where: { id } });
      return res.json({ success: true, message: 'Notification permanently deleted' });
    } else {
      await prisma.notification.update({ where: { id }, data: { isArchived: true } });
      return res.json({ success: true, message: 'Notification archived' });
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to process notification deletion' });
  }
});

// Restore Notification
router.put('/api/admin/notifications/:id/restore', verifyToken, isAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    await prisma.notification.update({ where: { id }, data: { isArchived: false } });
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to restore notification' });
  }
});


// Server Files (Uploads folder)
router.get('/api/admin/server-files', verifyToken, isAdmin, async (req, res) => {
  try {
    const uploadsDir = path.join(__dirname, '..', 'uploads');
    if (!fs.existsSync(uploadsDir)) return res.json([]);
    const files = fs.readdirSync(uploadsDir);
    const docs = files.filter(f => f.toLowerCase().endsWith('.pdf') || f.toLowerCase().endsWith('.doc') || f.toLowerCase().endsWith('.docx'));
    const result = docs.map(f => {
      const stats = fs.statSync(path.join(uploadsDir, f));
      return {
        name: f,
        url: `/uploads/${f}`,
        size: stats.size,
        createdAt: stats.birthtime
      };
    }).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to list server files' });
  }
});

router.delete('/api/admin/server-files/:filename', verifyToken, isAdmin, async (req, res) => {
  try {
    const filename = req.params.filename;
    if (filename.includes('..') || filename.includes('/')) return res.status(400).json({ error: 'Invalid filename' });
    const filepath = path.join(__dirname, '..', 'uploads', filename);
    if (fs.existsSync(filepath)) {
      fs.unlinkSync(filepath);
    }
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete file' });
  }
});

// Author: Upload image to Gallery Event
router.post('/api/author/gallery/:id/images', verifyToken, upload.single('photo'), async (req, res) => {
  try {
    const eventId = parseInt(req.params.id);
    const { caption } = req.body;

    if (!req.file) {
      return res.status(400).json({ error: 'No image provided' });
    }

    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(403).json({ error: 'Not an author' });

    // Validate event exists
    const event = await prisma.galleryEvent.findUnique({ where: { id: eventId } });
    if (!event) return res.status(404).json({ error: 'Gallery event not found' });

    // Append author name to caption automatically so Admin knows who uploaded it
    const finalCaption = caption ? `${caption} (Uploaded by ${author.name})` : `Uploaded by ${author.name}`;

    const newImage = await prisma.galleryImage.create({
      data: {
        galleryEventId: eventId,
        url: `/uploads/${req.file.filename}`,
        caption: finalCaption,
        dateTaken: new Date(),
        status: 'Pending'
      }
    });

    res.json(newImage);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to upload image' });
  }
});

router.delete('/api/author/gallery/images/:id', verifyToken, async (req, res) => {
  try {
    const imageId = parseInt(req.params.id);
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(403).json({ error: 'Not an author' });

    // Ensure the image exists and belongs to the author
    const image = await prisma.galleryImage.findUnique({ where: { id: imageId } });
    if (!image) return res.status(404).json({ error: 'Image not found' });

    if (!image.caption || !image.caption.includes(`Uploaded by ${author.name}`)) {
      return res.status(403).json({ error: 'You can only delete your own images' });
    }

    // Actually delete the image
    await prisma.galleryImage.delete({ where: { id: imageId } });
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete image' });
  }
});


// --- GALLERY ENDPOINTS ---

router.get('/api/gallery/events', async (req, res) => {
  try {
    await autoUpdatePastEvents();
    let events = await prisma.galleryEvent.findMany({
      orderBy: { date: 'desc' },
      include: {
        images: true,
        event: true,
        library: {
          include: {
            announcements: {
              orderBy: { registrationEndDate: 'asc' },
              take: 1
            }
          }
        }
      }
    });

    // Filter out Future (Upcoming), Pending Approval, and Rejected events, as well as any future dates
    const now = new Date();
    events = events.filter(e => {
      // Exclude 'Proposed Event'
      if (e.event && e.event.eventType === 'Proposed Event') return false;
      
      if (e.library) {
        // Only allow Airport Library / Flybrary in the gallery
        if (e.library.type !== 'Airport Library' && e.library.type !== 'Flybrary') return false;
        return true; 
      }
      
      if (new Date(e.date) > now) return false;
      if (!e.event) return true;
      if (['Pending Approval', 'Rejected'].includes(e.event.status)) return false;

      // If event status is 'Upcoming', check if it is already past or has uploaded gallery images
      if (e.event.status === 'Upcoming') {
        const isPast = isEventPastHelper(e.event);
        const hasImages = e.images && e.images.length > 0;
        if (!isPast && !hasImages) return false;
      }

      return true;
    });

    // Override date on library-linked GalleryEvents to use oldest drive date
    events = events.map(e => {
      if (e.library && e.library.announcements && e.library.announcements.length > 0) {
        const oldestDriveDate = e.library.announcements[0].registrationEndDate;
        return { ...e, date: oldestDriveDate || e.library.createdAt };
      }
      return e;
    });

    const existingEventIds = events.map(e => e.eventId).filter(Boolean);
    const existingLibraryIds = events.map(e => e.libraryId).filter(Boolean);

    const extraEventsRaw = await prisma.event.findMany({
      where: {
        id: { notIn: existingEventIds },
        eventType: { not: 'Proposed Event' },
        bannerUrl: { not: null, not: "" },
        status: { notIn: ['Pending Approval', 'Rejected'] }
      }
    });

    const extraEvents = extraEventsRaw.filter(e => {
      if (e.status === 'Upcoming') {
        return isEventPastHelper(e);
      }
      return true;
    });

    const extraLibraries = await prisma.library.findMany({
      where: {
        id: { notIn: existingLibraryIds },
        type: { in: ['Airport Library', 'Flybrary'] },
        bannerUrl: { not: null, not: "" }
      },
      include: {
        announcements: {
          orderBy: { registrationEndDate: 'asc' },
          take: 1
        }
      }
    });

    const virtualEvents = extraEvents.map(e => {
      return {
        id: `virtual-evt-${e.id}`,
        eventId: e.id,
        date: e.date,
        location: e.location,
        type: e.eventType,
        photoUrl: e.bannerUrl,
        event: e,
        images: []
      };
    }).filter(e => new Date(e.date) <= now);

    const virtualLibraries = extraLibraries.map(l => {
      // Use the oldest drive's registrationEndDate as the canonical date
      const oldestDriveDate =
        l.announcements && l.announcements.length > 0
          ? l.announcements[0].registrationEndDate
          : null;
      return ({
        id: `virtual-lib-${l.id}`,
        libraryId: l.id,
        date: oldestDriveDate || l.createdAt,
        location: `${l.airportName || ''}, ${l.city}`.trim().replace(/^,/, '').trim(),
        type: l.type || 'Airport Library',
        photoUrl: l.bannerUrl,
        library: l,
        images: []
      });
    }); // Libraries always show — no date filter

    events = [...events, ...virtualEvents, ...virtualLibraries];
    events.sort((a, b) => new Date(b.date) - new Date(a.date));

    res.json(events);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch gallery events' });
  }
});

router.get('/api/gallery/images', async (req, res) => {
  try {
    const { eventId } = req.query;
    const where = {};
    if (eventId) {
      where.galleryEventId = parseInt(eventId);
    }
    const images = await prisma.galleryImage.findMany({
      where,
      orderBy: { createdAt: 'desc' }
    });
    res.json(images);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch gallery images' });
  }
});


router.get('/api/admin/gallery/pending', verifyToken, isAdmin, async (req, res) => {
  try {
    const images = await prisma.galleryImage.findMany({
      where: { status: 'Pending' },
      include: { galleryEvent: true }
    });
    res.json(images);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch pending images' });
  }
});

router.put('/api/admin/gallery/images/:id/approve', verifyToken, isAdmin, async (req, res) => {
  try {
    const img = await prisma.galleryImage.update({
      where: { id: parseInt(req.params.id) },
      data: { status: 'Approved' }
    });
    res.json(img);
  } catch (err) {
    res.status(500).json({ error: 'Failed to approve image' });
  }
});

router.delete('/api/admin/gallery/images/:id', verifyToken, isAdmin, async (req, res) => {
  try {
    await prisma.galleryImage.delete({
      where: { id: parseInt(req.params.id) }
    });
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE IMAGE ERROR:', err);
    res.status(500).json({ error: 'Failed to reject image' });
  }
});

// Admin: Notify author of late delivery
router.post('/api/admin/authors/:id/notify-late', verifyToken, isAdmin, async (req, res) => {
  try {
    const authorId = parseInt(req.params.id);
    const { orderId, count, hours } = req.body;
    const author = await prisma.author.findUnique({ where: { id: authorId } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    let extraData = typeof author.extraData === 'string' ? JSON.parse(author.extraData || '{}') : (author.extraData || {});
    extraData = { ...extraData, lateNotificationDate: new Date().toISOString() };

    const updatedAuthor = await prisma.author.update({
      where: { id: authorId },
      data: { extraData }
    });

    if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
      const emailContent = `
        <p>Dear ${author.name},</p>
        <p>This is an automated notification from the Pune Authors' Association.</p>
        <p>You have <strong>${count || 'some'} pending item(s)</strong> for order <strong>${orderId || 'recent orders'}</strong> that have been delayed by <strong>${hours || 'more than 24'} hours</strong> (${req.body.delayType || 'Delay'}).</p>
        <p>Please log in to your Author Dashboard immediately to review and process pending orders. Continued delays may result in fines or account suspension.</p>
      `;
      sendNotificationEmail(author.email, "Urgent: Late Delivery Notification", emailWrap("Late Delivery Notice", emailContent));
    }

    // Notifications are handled dynamically via AuthorDashboard banner

    invalidateCache('adminAuthors');
    res.json(updatedAuthor);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to notify author' });
  }
});

// Admin: Charge late delivery fine
router.post('/api/admin/authors/:id/fine', verifyToken, isAdmin, async (req, res) => {
  try {
    const authorId = parseInt(req.params.id);
    const { amount, orderId, count, hours } = req.body;
    const author = await prisma.author.findUnique({ where: { id: authorId } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    let extraData = typeof author.extraData === 'string' ? JSON.parse(author.extraData || '{}') : (author.extraData || {});
    extraData.lateFines = (extraData.lateFines || 0) + Number(amount);
    if (!extraData.fineDate) {
      extraData.fineDate = new Date().toISOString();
    }

    const updatedAuthor = await prisma.author.update({
      where: { id: authorId },
      data: { extraData }
    });

    if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
      const emailContent = `
        <p>Dear ${author.name},</p>
        <p>A fine of <strong>₹${amount}</strong> has been charged to your account due to severe delays in fulfilling orders.</p>
        ${orderId ? `<p>Specifically, you had <strong>${count || 'multiple'} items</strong> pending for order <strong>${orderId}</strong> with a delay of <strong>${hours || 'more than 24'} hours</strong> (${req.body.delayType || 'Delay'}).</p>` : ''}
        <p>Your account will remain suspended for new orders until this fine is cleared. Please log in to your Author Dashboard to complete the payment.</p>
      `;
      sendNotificationEmail(author.email, "Action Required: Fine Imposed for Late Delivery", emailWrap("Fine Charged", emailContent));
    }

    invalidateCache('adminAuthors');
    res.json(updatedAuthor);
  } catch (err) {
    res.status(500).json({ error: 'Failed to apply fine' });
  }
});


router.get('/api/admin/reviews', verifyToken, isAdmin, async (req, res) => {
  try {
    const bookReviews = await prisma.bookReview.findMany({
      include: { book: { select: { title: true, author: { select: { name: true } } } } },
      orderBy: { createdAt: 'desc' }
    });
    const deliveryReviews = await prisma.orderItem.findMany({
      where: { feedbackRating: { not: null } },
      include: { book: { select: { title: true, author: { select: { name: true } } } }, order: { select: { customerName: true, id: true } } },
      orderBy: { deliveredAt: 'desc' }
    });
    res.json({ bookReviews, deliveryReviews });
  } catch (err) {
    console.error('Failed to fetch reviews:', err);
    res.status(500).json({ error: 'Failed to fetch reviews' });
  }
});

router.delete('/api/admin/reviews/:id', verifyToken, isAdmin, async (req, res) => {
  try {
    const reviewId = parseInt(req.params.id);
    await prisma.bookReview.delete({ where: { id: reviewId } });
    res.json({ success: true, message: 'Review deleted successfully' });
  } catch (err) {
    console.error('Failed to delete review:', err);
    res.status(500).json({ error: 'Failed to delete review' });
  }
});


// Escalate order
router.post('/api/admin/orders/:id/escalate', verifyToken, isAdmin, async (req, res) => {
  try {
    // In a real system, send email via AWS SES or SendGrid here
    console.log(`[ESCALATION] Email sent to author for order item ${req.params.id}`);
    res.json({ success: true, message: "Escalation email sent to author" });
  } catch (err) {
    res.status(500).json({ error: 'Failed to escalate' });
  }
});

// Notify low stock
router.post('/api/admin/authors/:id/notify-low-stock', verifyToken, isAdmin, async (req, res) => {
  try {
    const authorId = Number(req.params.id);
    const { bookId, title } = req.body;
    const author = await prisma.author.findUnique({ where: { id: authorId } });
    if (!author) return res.status(404).json({ error: 'Author not found' });

    let extraData = author.extraData || {};
    let lowStockAlerts = extraData.lowStockAlerts || [];
    lowStockAlerts.push({ bookId, title, timestamp: Date.now(), read: false });
    extraData.lowStockAlerts = lowStockAlerts;

    await prisma.author.update({
      where: { id: authorId },
      data: { extraData }
    });

    invalidateCache('adminAuthors');
    res.json({ success: true });
  } catch (err) {
    console.error('Failed to notify low stock:', err);
    res.status(500).json({ error: 'Failed to notify low stock' });
  }
});

// --- POSTAL API PROXY (bypass CORS) ---

router.get('/api/postal/state/:state', async (req, res) => {
  const https = require('https');
  const state = encodeURIComponent(req.params.state);
  const url = `https://api.postalpincode.in/postoffice/${state}`;

  https.get(url, (apiRes) => {
    let data = '';
    apiRes.on('data', chunk => data += chunk);
    apiRes.on('end', () => {
      try {
        res.json(JSON.parse(data));
      } catch (e) {
        res.status(500).json({ error: 'Failed to parse postal data' });
      }
    });
  }).on('error', (err) => {
    res.status(500).json({ error: 'Failed to fetch postal data' });
  });
});

router.get('/api/postal/pincode/:pincode', async (req, res) => {
  const https = require('https');
  const pincode = encodeURIComponent(req.params.pincode);
  const url = `https://api.postalpincode.in/pincode/${pincode}`;

  https.get(url, (apiRes) => {
    let data = '';
    apiRes.on('data', chunk => data += chunk);
    apiRes.on('end', () => {
      try {
        res.json(JSON.parse(data));
      } catch (e) {
        res.status(500).json({ error: 'Failed to parse postal data' });
      }
    });
  }).on('error', (err) => {
    res.status(500).json({ error: 'Failed to fetch postal data' });
  });
});

router.get('/api/postal/postoffice/:district', async (req, res) => {
  const https = require('https');
  const district = encodeURIComponent(req.params.district);
  const url = `https://api.postalpincode.in/postoffice/${district}`;

  https.get(url, (apiRes) => {
    let data = '';
    apiRes.on('data', chunk => data += chunk);
    apiRes.on('end', () => {
      try {
        res.json(JSON.parse(data));
      } catch (e) {
        res.status(500).json({ error: 'Failed to parse postal data' });
      }
    });
  }).on('error', (err) => {
    res.status(500).json({ error: 'Failed to fetch postal data' });
  });
});


// ----------------- POS SYSTEM ROUTES -----------------
router.get('/api/pos/events/:eventId/pos-inventory', optionalVerifyToken, async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    const event = await prisma.event.findUnique({ where: { id: eventId } });
    if (!event) return res.status(404).json({ error: 'Event not found' });

    const eventBooks = await prisma.eventBook.findMany({
      where: { eventId, isArchived: false },
      include: { book: { include: { author: true } } }
    });

    let author = null;
    let filteredEventBooks = eventBooks;
    if (req.user && (req.user.role || '').toUpperCase() !== 'ADMIN') {
      author = await prisma.author.findUnique({ where: { email: req.user.email } });
      if (author) {
        filteredEventBooks = eventBooks.filter(eb => eb.book.authorId === author.id);
      }
    }

    res.json({ event, eventBooks: filteredEventBooks, author });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load POS inventory' });
  }
});

router.get('/api/pos/events/:eventId/pos-sales-summary', optionalVerifyToken, async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    let authorIdFilter;
    if (req.user && (req.user.role || '').toUpperCase() !== 'ADMIN') {
      const author = await prisma.author.findUnique({ where: { email: req.user.email } });
      if (author) {
        authorIdFilter = author.id;
      }
    }

    const orderWhere = { eventId, paymentStatus: 'CONFIRMED' };
    if (authorIdFilter) orderWhere.authorId = authorIdFilter;

    const orders = await prisma.posOrder.findMany({
      where: orderWhere,
      include: { items: { include: { book: true } } },
      orderBy: { createdAt: 'desc' }
    });

    const bookWhere = { eventId };
    if (authorIdFilter) bookWhere.authorId = authorIdFilter;

    const eventBooks = await prisma.eventBook.findMany({
      where: bookWhere,
      include: { book: true }
    });

    let totalSales = 0;
    let totalRevenue = 0;
    let todaySales = 0;
    let todayRevenue = 0;
    const bookSalesCount = {};

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    for (const order of orders) {
      totalRevenue += order.totalAmount;
      const isToday = new Date(order.createdAt) >= today;
      if (isToday) todayRevenue += order.totalAmount;

      for (const item of order.items) {
        totalSales += item.quantity;
        if (isToday) todaySales += item.quantity;

        if (!bookSalesCount[item.bookId]) {
          bookSalesCount[item.bookId] = { title: item.book.title, count: 0 };
        }
        bookSalesCount[item.bookId].count += item.quantity;
      }
    }

    const topSellingBooks = Object.values(bookSalesCount)
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    res.json({
      summary: {
        totalSales,
        totalRevenue,
        todaySales,
        todayRevenue,
        topSellingBooks,
        totalTransactions: orders.length,
        totalBooksSold: totalSales
      },
      posOrders: orders,
      eventBooks
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load POS summary' });
  }
});

router.post('/api/pos/events/:eventId/pos-checkout', optionalVerifyToken, async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    const { items, paymentMethod } = req.body;

    if (!items || items.length === 0) return res.status(400).json({ error: 'No items in cart' });

    await prisma.$transaction(async (tx) => {
      let totalAmount = 0;
      const orderItems = [];

      // We'll map the POS Order to the primary author of the first book as a generic tracking,
      // or we could make authorId nullable. For now, since schema requires authorId:
      const firstBook = await tx.book.findUnique({ where: { id: items[0].bookId } });
      const genericAuthorId = firstBook ? firstBook.authorId : 1;

      for (const item of items) {
        const book = await tx.book.findUnique({ where: { id: item.bookId } });
        if (!book) throw new Error(`Book not found: ${item.bookId}`);

        const eventBook = await tx.eventBook.findFirst({
          where: { eventId, bookId: item.bookId }
        });

        if (!eventBook) throw new Error(`Book not listed in this event: ${book.title}`);
        const available = eventBook.listedStock - eventBook.soldStock - eventBook.returnedStock;
        if (available < item.quantity) throw new Error(`Insufficient stock for ${book.title}`);

        totalAmount += book.mrp * item.quantity;

        const todayDateStr = new Date().toDateString();
        let currentDailySales = eventBook.manualDailySales || {};
        if (typeof currentDailySales !== 'object') currentDailySales = {};

        let todaySales = currentDailySales[todayDateStr] || { sold: 0, revenue: 0 };
        todaySales.sold = (todaySales.sold || 0) + item.quantity;
        todaySales.revenue = (todaySales.revenue || 0) + (book.mrp * item.quantity);
        currentDailySales[todayDateStr] = todaySales;

        await tx.eventBook.update({
          where: { id: eventBook.id },
          data: {
            soldStock: { increment: item.quantity },
            manualDailySales: currentDailySales
          }
        });

        const eventAuthor = await tx.eventAuthor.findFirst({
          where: { eventId, authorId: book.authorId }
        });

        if (eventAuthor) {
          await tx.eventAuthor.update({
            where: { id: eventAuthor.id },
            data: {
              manualTotalSold: { increment: item.quantity },
              manualTotalRevenue: { increment: (book.mrp * item.quantity) }
            }
          });
        }

        orderItems.push({
          bookId: item.bookId,
          quantity: item.quantity,
          price: book.mrp
        });
      }

      await tx.posOrder.create({
        data: {
          eventId,
          authorId: genericAuthorId,
          totalAmount,
          paymentMethod: paymentMethod || 'CASH',
          paymentStatus: 'CONFIRMED',
          saleSource: 'BOOK_FAIR',
          items: {
            create: orderItems
          }
        }
      });
    }, { maxWait: 15000, timeout: 30000 });

    invalidateCache('admin:dashboard-stats');
    invalidateCache('author:group-analytics');

    // Invalidate caches for all authors involved in this POS sale
    const authorIds = new Set();
    for (const item of items) {
      const book = await prisma.book.findUnique({ where: { id: item.bookId }, include: { author: true } });
      if (book && book.author && !authorIds.has(book.author.id)) {
        authorIds.add(book.author.id);
        invalidateCache(`author:dashboard:${book.author.email}`);
      }
    }

    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message || 'Checkout failed' });
  }
});

router.delete('/api/pos/orders/:orderId', optionalVerifyToken, async (req, res) => {
  try {
    const orderId = parseInt(req.params.orderId);
    if (isNaN(orderId)) return res.status(400).json({ error: 'Invalid order ID' });

    await prisma.$transaction(async (tx) => {
      const posOrder = await tx.posOrder.findUnique({
        where: { id: orderId },
        include: { items: { include: { book: true } } }
      });

      if (!posOrder) throw new Error('Order not found');

      const dateStr = new Date(posOrder.createdAt).toDateString();

      for (const item of posOrder.items) {
        const eventBook = await tx.eventBook.findFirst({
          where: { eventId: posOrder.eventId, bookId: item.bookId }
        });

        if (eventBook) {
          let currentDailySales = eventBook.manualDailySales || {};
          if (typeof currentDailySales !== 'object') currentDailySales = {};

          if (currentDailySales[dateStr]) {
            currentDailySales[dateStr].sold = Math.max(0, (currentDailySales[dateStr].sold || 0) - item.quantity);
            currentDailySales[dateStr].revenue = Math.max(0, (currentDailySales[dateStr].revenue || 0) - (item.price * item.quantity));
          }

          await tx.eventBook.update({
            where: { id: eventBook.id },
            data: {
              soldStock: { decrement: item.quantity },
              manualDailySales: currentDailySales
            }
          });
        }

        const eventAuthor = await tx.eventAuthor.findFirst({
          where: { eventId: posOrder.eventId, authorId: item.book.authorId }
        });

        if (eventAuthor) {
          await tx.eventAuthor.update({
            where: { id: eventAuthor.id },
            data: {
              manualTotalSold: { decrement: item.quantity },
              manualTotalRevenue: { decrement: (item.price * item.quantity) }
            }
          });
        }
      }

      await tx.posOrderItem.deleteMany({ where: { posOrderId: posOrder.id } });
      await tx.posOrder.delete({ where: { id: posOrder.id } });

      // Pass author IDs out of transaction to invalidate cache
      const affectedAuthors = new Set();
      for (const item of posOrder.items) {
        affectedAuthors.add(item.book.authorId);
      }
      req.affectedAuthorIds = Array.from(affectedAuthors);
    });

    invalidateCache('admin:dashboard-stats');
    invalidateCache('author:group-analytics');
    if (req.affectedAuthorIds) {
      for (const authorId of req.affectedAuthorIds) {
        const author = await prisma.author.findUnique({ where: { id: authorId } });
        if (author) invalidateCache(`author:dashboard:${author.email}`);
      }
    }

    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message || 'Failed to delete POS order' });
  }
});

router.post('/api/pos/events/:eventId/add-stock', optionalVerifyToken, async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId);
    const targetBookId = parseInt(req.body.bookId);
    const qty = parseInt(req.body.quantity);

    if (!eventId || isNaN(eventId) || !targetBookId || isNaN(targetBookId) || isNaN(qty) || qty <= 0) {
      return res.status(400).json({ error: 'Valid eventId, bookId, and positive quantity are required' });
    }

    let lowStockBook = null;
    let bookAuthor = null;

    await prisma.$transaction(async (tx) => {
      const eventBook = await tx.eventBook.findFirst({ where: { eventId, bookId: targetBookId } });
      if (!eventBook) {
        const err = new Error('Book not in event');
        err.statusCode = 404;
        throw err;
      }

      const book = await tx.book.findUnique({ where: { id: targetBookId }, include: { author: true } });
      if (!book) {
        const err = new Error('Book not found');
        err.statusCode = 404;
        throw err;
      }

      if (book.stock < qty) {
        const err = new Error(`Insufficient stock in main inventory for "${book.title}". Available: ${book.stock}, requested: ${qty}.`);
        err.statusCode = 400;
        throw err;
      }

      const updatedBook = await tx.book.update({
        where: { id: targetBookId },
        data: { stock: { decrement: qty } }
      });

      await tx.stockHistory.create({
        data: {
          bookId: targetBookId,
          changeQty: -qty,
          lastStock: book.stock,
          currentStock: updatedBook.stock,
          status: 'Approved'
        }
      });

      await tx.eventBook.update({
        where: { id: eventBook.id },
        data: { listedStock: { increment: qty } }
      });

      bookAuthor = book.author;
      if (updatedBook.stock < 10) {
        lowStockBook = updatedBook;
      }
    });

    if (lowStockBook && bookAuthor) {
      fireStockAlert(lowStockBook.id, lowStockBook.title, bookAuthor).catch(() => { });
    }
    if (bookAuthor?.email) {
      invalidateCache(`author:dashboard:${bookAuthor.email}`);
      invalidateCache(`author:events:${bookAuthor.email}`);
    }

    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(err.statusCode || 500).json({ error: err.message || 'Failed to add stock' });
  }
});
// ----------------------------------------------------

// ============================================================
// INVENTORY & DISTRIBUTION — HELPER + 3 NEW API ENDPOINTS
// ============================================================

/**
 * fireStockAlert — Fires a low-stock notification to the author + admin.
 * Has a 24-hour dedup guard to prevent notification spam.
 * Must be called OUTSIDE of Prisma transactions (uses external I/O).
 */
const fireStockAlert = async (bookId, bookTitle, author) => {
  try {
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentAlert = await prisma.notification.findFirst({
      where: {
        message: { contains: `[LOW_STOCK:${bookId}]` },
        createdAt: { gt: oneDayAgo }
      }
    });
    if (recentAlert) return; // Already alerted within 24 hours

    const alertMsg = `[LOW_STOCK:${bookId}] Low stock alert: "${bookTitle}" has fewer than 10 copies remaining.`;

    // In-app notification for the author
    await prisma.notification.create({
      data: { message: alertMsg, target: author.name }
    });
  } catch (err) {
    console.error('[fireStockAlert] Failed:', err.message);
  }
};

// Helper for Unified Ledger Calculation
async function computeBookInventory(books) {
  if (!books || books.length === 0) return [];

  const bookIds = books.map(b => b.id);

  const CUTOFF_DATE = new Date('2026-07-08T00:00:00Z');

  // Aggregate web order quantities per book (upcoming only)
  const orderItemAgg = await prisma.orderItem.groupBy({
    by: ['bookId'],
    where: {
      bookId: { in: bookIds },
      status: { in: ['Pending Verification', 'Accepted', 'Dispatched', 'Completed', 'Delivered'] },
      createdAt: { gte: CUTOFF_DATE }
    },
    _sum: { quantity: true },
    _max: { createdAt: true }
  });

  // Aggregate donation quantities per book (upcoming only)
  const donationAgg = await prisma.donationBook.groupBy({
    by: ['bookId'],
    where: {
      bookId: { in: bookIds },
      createdAt: { gte: CUTOFF_DATE }
    },
    _sum: { quantityDonated: true },
    _max: { createdAt: true }
  });

  // Aggregate event listed stock per book — EXCLUDE Legacy Archive events
  const eventBooksRaw = await prisma.eventBook.findMany({
    where: {
      bookId: { in: bookIds },
      event: {
        status: { not: 'Legacy Archive' },
        livePosEnabled: true
      }
    },
    include: {
      event: { select: { id: true, name: true, location: true, status: true } }
    }
  });

  // Latest event activity
  const eventAgg = await prisma.eventBook.groupBy({
    by: ['bookId'],
    where: { bookId: { in: bookIds } },
    _max: { createdAt: true }
  });

  // Stock history logs
  const stockHistoryList = await prisma.stockHistory.findMany({
    where: { bookId: { in: bookIds } },
    orderBy: { updatedAt: 'desc' }
  });

  // Granular donation breakdown per book (library-level, upcoming only)
  const donationBooksRaw = await prisma.donationBook.findMany({
    where: {
      bookId: { in: bookIds },
      createdAt: { gte: CUTOFF_DATE }
    },
    include: {
      registration: {
        include: {
          announcement: { include: { library: { select: { id: true, name: true, city: true } } } }
        }
      }
    }
  });

  // Build lookup maps
  const webSoldMap = {};
  const lastActivityMap = {};

  orderItemAgg.forEach(r => {
    webSoldMap[r.bookId] = r._sum.quantity || 0;
    if (r._max.createdAt) {
      if (!lastActivityMap[r.bookId] || r._max.createdAt > lastActivityMap[r.bookId]) {
        lastActivityMap[r.bookId] = r._max.createdAt;
      }
    }
  });

  const airportMap = {};
  donationAgg.forEach(r => {
    airportMap[r.bookId] = r._sum.quantityDonated || 0;
    if (r._max.createdAt) {
      if (!lastActivityMap[r.bookId] || r._max.createdAt > lastActivityMap[r.bookId]) {
        lastActivityMap[r.bookId] = r._max.createdAt;
      }
    }
  });

  eventAgg.forEach(r => {
    if (r._max.createdAt) {
      if (!lastActivityMap[r.bookId] || r._max.createdAt > lastActivityMap[r.bookId]) {
        lastActivityMap[r.bookId] = r._max.createdAt;
      }
    }
  });

  const eventMap = {};
  const eventBreakdownMap = {};
  eventBooksRaw.forEach(eb => {
    eventMap[eb.bookId] = (eventMap[eb.bookId] || 0) + eb.listedStock;
    if (!eventBreakdownMap[eb.bookId]) eventBreakdownMap[eb.bookId] = [];
    eventBreakdownMap[eb.bookId].push({
      type: 'event',
      label: eb.event.name,
      location: eb.event.location,
      status: eb.event.status,
      quantity: eb.listedStock,
      sold: eb.soldStock
    });
  });

  const donationBreakdownMap = {};
  donationBooksRaw.forEach(db => {
    const lib = db.registration?.announcement?.library;
    if (!donationBreakdownMap[db.bookId]) donationBreakdownMap[db.bookId] = [];
    donationBreakdownMap[db.bookId].push({
      type: 'airport',
      label: lib ? `${lib.name}${lib.city ? `, ${lib.city}` : ''}` : 'Airport Library',
      quantity: db.quantityDonated
    });
  });

  return books.map(book => {
    const webSold = webSoldMap[book.id] || 0;
    const airportQty = airportMap[book.id] || 0;
    const eventQty = eventMap[book.id] || 0;
    const stockHistory = stockHistoryList.filter(h => h.bookId === book.id);

    // Reconstruct the initial total stock entered by adding back all database decrements
    const masterStock = book.stock + webSold + airportQty + eventQty;
    // Current stock is simply the database stock since the database already deducts web sales, airport donations, and event listed stock
    const currentStock = book.stock;
    const hasPending = stockHistory.some(h => h.status === 'Pending');

    const distributionBreakdown = [
      ...(donationBreakdownMap[book.id] || []),
      ...(eventBreakdownMap[book.id] || [])
    ];

    // Last activity fallback to book.createdAt
    const lastActivityDate = lastActivityMap[book.id] || book.createdAt;

    // Check if stale (no activity in last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const isStale = new Date(lastActivityDate) < thirtyDaysAgo;

    return {
      id: book.id,
      title: book.title,
      authorName: book.author ? book.author.name : 'Unknown',
      authorId: book.authorId,
      mrp: book.mrp,
      masterStock,
      currentStock,
      webSold,
      airportQty,
      eventQty,
      lastActivity: lastActivityDate,
      isLowStock: currentStock < 10,
      isStale,
      distributionBreakdown,
      genre: book.genre,
      coverUrl: book.coverImage,
      stockHistory,
      hasPending
    };
  });
}

// GET /api/author/inventory
// Returns per-book inventory with dynamic distribution breakdown
router.get('/api/author/inventory', verifyToken, async (req, res) => {
  try {
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(403).json({ error: 'Not an author' });

    let books = await prisma.book.findMany({
      where: { authorId: author.id },
      orderBy: { createdAt: 'asc' }
    });

    // Inject authorName for the helper
    books = books.map(b => ({ ...b, authorName: author.name }));

    const enriched = await computeBookInventory(books);
    res.json(enriched);
  } catch (err) {
    console.error('[GET /api/author/inventory]', err);
    res.status(500).json({ error: 'Failed to fetch inventory' });
  }
});


// PUT /api/author/books/:id/stock
// Accepts positive OR negative addQty. Positive = restock, Negative = manual deduction.
router.put('/api/author/books/:id/stock', verifyToken, async (req, res) => {
  try {
    const bookId = parseInt(req.params.id);
    const { addQty } = req.body;
    if (addQty === undefined || addQty === null || isNaN(parseInt(addQty)) || parseInt(addQty) === 0) {
      return res.status(400).json({ error: 'addQty must be a non-zero integer (positive to add, negative to remove)' });
    }

    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(403).json({ error: 'Not an author' });

    const book = await prisma.book.findFirst({ where: { id: bookId, authorId: author.id } });
    if (!book) return res.status(404).json({ error: 'Book not found or not yours' });

    const qty = parseInt(addQty);
    const newStock = book.stock + qty;

    // Guard: prevent total stock going negative
    if (newStock < 0) {
      return res.status(400).json({
        error: `Stock cannot be less than zero. Current: ${book.stock}, adjustment: ${qty} → would result in ${newStock}.`
      });
    }

    // Actually update the book stock
    await prisma.book.update({
      where: { id: book.id },
      data: { stock: newStock }
    });

    const history = await prisma.stockHistory.create({
      data: {
        bookId: bookId,
        changeQty: qty,
        lastStock: book.stock,
        currentStock: newStock,
        status: 'Approved'
      }
    });

    invalidateCache(`author:dashboard:${req.user.email}`);
    res.json({ id: book.id, title: book.title, currentStock: newStock, adjustment: qty, pending: false });
  } catch (err) {
    console.error('[PUT /api/author/books/:id/stock]', err);
    res.status(500).json({ error: 'Failed to update stock' });
  }
});

// POST /api/author/inventory/validate-event
// Pre-registration validation: checks if requestedQty <= currentStock
router.post('/api/author/inventory/validate-event', verifyToken, async (req, res) => {
  try {
    const { bookId, requestedQty } = req.body;
    if (!bookId || !requestedQty) return res.status(400).json({ error: 'bookId and requestedQty are required' });

    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(403).json({ error: 'Not an author' });

    const book = await prisma.book.findFirst({ where: { id: parseInt(bookId), authorId: author.id } });
    if (!book) return res.status(404).json({ error: 'Book not found' });

    const currentStock = book.stock;
    const qty = parseInt(requestedQty);
    const valid = currentStock >= qty;

    res.json({
      valid,
      currentStock,
      requestedQty: qty,
      message: valid
        ? `Sufficient stock available (${currentStock} copies).`
        : `Insufficient inventory. Please update your master inventory stock before registering. Available: ${currentStock}, Requested: ${qty}.`
    });
  } catch (err) {
    console.error('[POST /api/author/inventory/validate-event]', err);
    res.status(500).json({ error: 'Validation failed' });
  }
});

// ----------------------------------------------------
// ADMIN INVENTORY PORTAL ROUTES
// ----------------------------------------------------

// POST /api/admin/inventory/ping-author
router.post('/api/admin/inventory/ping-author', verifyToken, isAdmin, async (req, res) => {
  try {
    const { bookId, authorId } = req.body;
    const author = await prisma.author.findUnique({ where: { id: parseInt(authorId) } });
    const book = await prisma.book.findUnique({ where: { id: parseInt(bookId) } });

    if (!author || !book) return res.status(404).json({ error: 'Not found' });

    // Add to lowStockAlerts in extraData so it shows in Author Pending Actions
    const currentExtraData = (author.extraData && typeof author.extraData === 'object' && !Array.isArray(author.extraData)) ? author.extraData : {};
    const existingAlerts = currentExtraData.lowStockAlerts || [];

    await prisma.author.update({
      where: { id: author.id },
      data: {
        extraData: {
          ...currentExtraData,
          lowStockAlerts: [
            ...existingAlerts,
            { bookId: book.id, title: book.title, timestamp: Date.now(), read: false }
          ]
        }
      }
    });

    await prisma.notification.create({
      data: {
        message: `The Admin team has noticed your inventory for "${book.title}" is running low. Please update your master stock in your dashboard to ensure continued distribution.`,
        target: author.name
      }
    });

    if (author.email) {
      const emailHtml = emailWrap("Restock Request", `
        <p>Hi ${author.name},</p>
        <p>The Admin team has noticed your inventory for <strong>${book.title}</strong> is running low.</p>
        <p style="color:#b44d28;font-weight:bold;">Action required: Update your master stock in your dashboard to ensure continued distribution.</p>
      `);
      try {
        await sendNotificationEmail(author.email, `Restock Request: ${book.title}`, emailHtml);
      } catch (emailErr) {
        console.error('[POST ping-author] Email failed:', emailErr);
        return res.status(500).json({ error: 'Database updated, but failed to send email. Please verify SMTP credentials.' });
      }
    }

    res.json({ success: true });
  } catch (err) {
    console.error('[POST ping-author]', err);
    res.status(500).json({ error: 'Failed to ping author' });
  }
});

// PUT /api/admin/inventory/approve/:historyId
router.put('/api/admin/inventory/approve/:historyId', verifyToken, isAdmin, async (req, res) => {
  try {
    const historyId = parseInt(req.params.historyId);
    const { action } = req.body;

    const history = await prisma.stockHistory.findUnique({ where: { id: historyId }, include: { book: { include: { author: true } } } });
    if (!history) return res.status(404).json({ error: 'Not found' });
    if (history.status !== 'Pending') return res.status(400).json({ error: 'Already processed' });

    if (action === 'reject') {
      await prisma.stockHistory.update({
        where: { id: historyId },
        data: { status: 'Rejected' }
      });
      return res.json({ success: true, status: 'Rejected' });
    }

    const newStock = history.book.stock + history.changeQty;

    await prisma.$transaction([
      prisma.book.update({
        where: { id: history.bookId },
        data: { stock: newStock }
      }),
      prisma.stockHistory.update({
        where: { id: historyId },
        data: { status: 'Approved', currentStock: newStock, lastStock: history.book.stock }
      })
    ]);

    if (history.changeQty < 0 && newStock < 10 && history.book.stock >= 10) {
      fireStockAlert(history.bookId, history.book.title, history.book.author).catch(() => { });
    } else if (newStock >= 10) {
      const tag = `[LOW_STOCK:${history.bookId}]`;
      await prisma.notification.deleteMany({
        where: { message: { contains: tag } }
      }).catch(() => { });
    }

    invalidateCache(`author:dashboard:${history.book.author.email}`);
    res.json({ success: true, status: 'Approved' });
  } catch (err) {
    console.error('[PUT /api/admin/inventory/approve]', err);
    res.status(500).json({ error: 'Failed to approve inventory' });
  }
});

// GET /api/admin/inventory
router.get('/api/admin/inventory', verifyToken, isAdmin, async (req, res) => {
  try {
    const { page = 1, limit = 50, search = '', lowStock } = req.query;
    const isExport = req.query.export === 'true';
    const skip = (Number(page) - 1) * Number(limit);

    let whereClause = {
      isArchived: false,
      author: { isArchived: false }
    };

    if (search) {
      whereClause.AND = [
        {
          OR: [
            { title: { contains: search } },
            { author: { name: { contains: search } } }
          ]
        }
      ];
    }

    if (lowStock === 'true') {
      whereClause.stock = { lt: 10 };
    }

    if (isExport) {
      const allBooks = await prisma.book.findMany({
        where: whereClause,
        include: { author: { select: { name: true } } },
        orderBy: { title: 'asc' }
      });

      const enrichedBooks = await computeBookInventory(allBooks);

      const ExcelJS = require('exceljs');
      const workbook = new ExcelJS.Workbook();
      const worksheet = workbook.addWorksheet('Inventory');

      worksheet.columns = [
        { key: 'sno', width: 6 },
        { key: 'title', width: 40 },
        { key: 'author', width: 30 },
        { key: 'masterStock', width: 15 },
        { key: 'webSold', width: 15 },
        { key: 'airportQty', width: 15 },
        { key: 'eventQty', width: 15 },
        { key: 'currentStock', width: 15 },
        { key: 'lastActivity', width: 20 }
      ];

      worksheet.mergeCells('A1:I1');
      const titleCell = worksheet.getCell('A1');
      titleCell.value = 'INVENTORY & DISTRIBUTION REPORT';
      titleCell.font = { bold: true, size: 12 };
      titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
      titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF00FFFF' } }; // Cyan
      titleCell.border = { top: { style: 'medium' }, left: { style: 'medium' }, right: { style: 'medium' }, bottom: { style: 'medium' } };

      const headerRow = worksheet.addRow({
        sno: 'S.No',
        title: 'Title',
        author: 'Author',
        masterStock: 'Master Stock',
        webSold: 'Web Sold',
        airportQty: 'Airport Qty',
        eventQty: 'Event Qty',
        currentStock: 'Current Stock',
        lastActivity: 'Last Activity'
      });

      headerRow.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: 'FF000000' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } }; // Yellow
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
      });

      enrichedBooks.forEach((b, i) => {
        const addedRow = worksheet.addRow({
          sno: i + 1,
          title: b.title,
          author: b.authorName,
          masterStock: b.masterStock,
          webSold: b.webSold,
          airportQty: b.airportQty,
          eventQty: b.eventQty,
          currentStock: b.currentStock,
          lastActivity: new Date(b.lastActivity).toLocaleDateString('en-GB')
        });

        addedRow.eachCell((cell, colNumber) => {
          cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
          cell.font = { name: 'Arial', size: 10, color: { argb: '000000' } };

          let colBgColor = 'FFFFFF';
          if (colNumber === 2) colBgColor = 'FF8B8B'; // Light red (Title)
          else if (colNumber === 3) colBgColor = 'FFD2A3'; // Light orange (Author)
          else if (colNumber === 4) colBgColor = 'D4D8DD'; // Light gray (Master Stock)
          else if (colNumber === 5) colBgColor = 'B3E5FC'; // Light cyan (Web Sold)
          else if (colNumber === 6 || colNumber === 7) colBgColor = 'DDA0DD'; // Lavender (Event/Airport Qty)
          else if (colNumber === 9) colBgColor = 'C8E6C9'; // Light green (Last Activity)

          if (colNumber !== 8) { // 8 is Current Stock, colored dynamically below
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colBgColor } };
          }
        });

        let stockColor = 'FFFFFFFF';
        if (b.currentStock <= 5) stockColor = 'FFF4C2C2'; // Peach/Pink for low stock
        else if (b.currentStock <= 20) stockColor = 'FFFFFF00'; // Yellow for medium
        else stockColor = 'FF90EE90'; // Light green for good stock

        addedRow.getCell('currentStock').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: stockColor } };

        addedRow.getCell('sno').alignment = { horizontal: 'center' };
        addedRow.getCell('masterStock').alignment = { horizontal: 'center' };
        addedRow.getCell('webSold').alignment = { horizontal: 'center' };
        addedRow.getCell('airportQty').alignment = { horizontal: 'center' };
        addedRow.getCell('eventQty').alignment = { horizontal: 'center' };
        addedRow.getCell('currentStock').alignment = { horizontal: 'center', vertical: 'middle' };
        addedRow.getCell('lastActivity').alignment = { horizontal: 'center' };
      });

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename=inventory_export.xlsx');
      await workbook.xlsx.write(res);
      return res.end();
    }

    // We need to fetch all active books to compute accurate global KPIs based on dynamic inventory logic
    const allBooks = await prisma.book.findMany({
      where: { isArchived: false, author: { isArchived: false } },
      include: { author: { select: { name: true } } }
    });
    const enrichedGlobalBooks = await computeBookInventory(allBooks);

    // In-memory filter & sort to properly float pending to the top
    let filtered = enrichedGlobalBooks;
    if (search) {
      const s = search.toLowerCase();
      filtered = filtered.filter(b =>
        b.title.toLowerCase().includes(s) ||
        b.authorName.toLowerCase().includes(s)
      );
    }
    if (lowStock === 'true') {
      filtered = filtered.filter(b => b.currentStock < 10);
    }

    // Sort: Pending first, then Low Stock, then A-Z
    filtered.sort((a, b) => {
      if (a.hasPending && !b.hasPending) return -1;
      if (!a.hasPending && b.hasPending) return 1;

      const aLow = a.currentStock < 10;
      const bLow = b.currentStock < 10;
      if (aLow && !bLow) return -1;
      if (!aLow && bLow) return 1;

      return a.title.localeCompare(b.title);
    });

    const total = filtered.length;
    const enrichedBooks = filtered.slice(skip, skip + Number(limit));

    // Global stats across active platform books
    const globalTotalTitles = await prisma.book.count({
      where: { isArchived: false, author: { isArchived: false } }
    });

    // Removed duplicate declaration of allBooks and enrichedGlobalBooks

    const globalLowStock = enrichedGlobalBooks.filter(b => b.currentStock < 10).length;

    // Dead Stock: No activity in last 30 days
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const staleInventory = enrichedGlobalBooks.filter(b => new Date(b.lastActivity) < thirtyDaysAgo).length;

    // Pending Restocks: Pinged authors in the last 14 days whose books are STILL low stock
    const fourteenDaysAgo = new Date();
    fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);
    const recentPings = await prisma.notification.findMany({
      where: {
        message: { contains: 'running low' },
        createdAt: { gte: fourteenDaysAgo }
      }
    });
    const pingedAuthorNames = new Set(recentPings.map(n => n.target));
    const pendingRestocks = enrichedGlobalBooks.filter(b => b.currentStock < 10 && pingedAuthorNames.has(b.authorName)).length;

    res.json({
      data: enrichedBooks,
      meta: {
        total,
        page: Number(page),
        limit: Number(limit),
        globalStats: {
          totalTitles: globalTotalTitles,
          staleInventory,
          pendingRestocks,
          globalLowStock
        }
      }
    });

  } catch (err) {
    console.error('[GET admin inventory]', err);
    res.status(500).json({ error: 'Failed to fetch admin inventory' });
  }
});

// ----------------------------------------------------
// GLOBAL SALES ANALYTICS
// ----------------------------------------------------
router.get('/api/admin/sales-analytics', verifyToken, isAdmin, async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    const dateFilter = {};
    if (startDate && endDate) {
      dateFilter.gte = new Date(startDate);
      dateFilter.lte = new Date(endDate);
    }

    // 1. Fetch Web Orders
    const webOrders = await prisma.orderItem.findMany({
      where: {
        createdAt: Object.keys(dateFilter).length > 0 ? dateFilter : undefined,
        order: { status: { in: ['Completed', 'Delivered', 'Shipped', 'Dispatched'] } },
        status: { notIn: ['Cancelled', 'Rejected'] }
      },
      include: {
        order: { select: { customerName: true, id: true } },
        book: { select: { title: true, mrp: true, author: { select: { name: true } } } }
      }
    });

    // 2. Fetch POS Orders
    const posOrders = await prisma.posOrderItem.findMany({
      where: {
        createdAt: Object.keys(dateFilter).length > 0 ? dateFilter : undefined,
        posOrder: { paymentStatus: 'CONFIRMED' }
      },
      include: {
        posOrder: { select: { id: true, event: { select: { name: true } } } },
        book: { select: { title: true, author: { select: { name: true } } } }
      }
    });

    // 3. Fetch Event Manual Sales (if they have dates)
    const manualSales = await prisma.eventAuthor.findMany({
      where: {
        manualTotalSold: { gt: 0 },
        ...(Object.keys(dateFilter).length > 0 ? { createdAt: dateFilter } : {})
      },
      include: {
        event: { select: { name: true } },
        author: { select: { name: true } }
      }
    });

    const ledger = [];
    let totalRevenue = 0;
    let totalUnits = 0;

    webOrders.forEach(item => {
      const revenue = item.quantity * (item.book?.mrp || 0);
      totalRevenue += revenue;
      totalUnits += item.quantity;
      ledger.push({
        date: item.createdAt,
        channel: 'Web',
        refId: `ORD-${String(item.order.id).padStart(4, '0')}`,
        customer: item.order.customerName,
        title: item.book.title,
        author: item.book.author.name,
        qty: item.quantity,
        revenue: revenue
      });
    });

    posOrders.forEach(item => {
      const revenue = item.quantity * item.price;
      totalRevenue += revenue;
      totalUnits += item.quantity;
      ledger.push({
        date: item.createdAt,
        channel: 'POS',
        refId: `POS-${String(item.posOrder.id).padStart(4, '0')}`,
        customer: 'Walk-in (POS)',
        title: item.book.title,
        author: item.book.author.name,
        qty: item.quantity,
        revenue: revenue
      });
    });

    manualSales.forEach(item => {
      totalRevenue += item.manualTotalRevenue || 0;
      totalUnits += item.manualTotalSold || 0;
      ledger.push({
        date: item.createdAt,
        channel: 'Manual',
        refId: `EVT-${item.eventId}`,
        customer: 'Walk-in (Manual)',
        title: 'Mixed Books',
        author: item.author.name,
        qty: item.manualTotalSold || 0,
        revenue: item.manualTotalRevenue || 0
      });
    });

    ledger.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    const bookMap = {};
    const authorMap = {};
    const channelMap = { Web: 0, POS: 0, Manual: 0 };

    ledger.forEach(item => {
      if (channelMap[item.channel] !== undefined) {
        channelMap[item.channel] += item.revenue;
      }

      if (item.channel !== 'Manual') {
        if (!bookMap[item.title]) bookMap[item.title] = { title: item.title, qty: 0, revenue: 0, author: item.author };
        bookMap[item.title].qty += item.qty;
        bookMap[item.title].revenue += item.revenue;
      }

      if (!authorMap[item.author]) authorMap[item.author] = { author: item.author, revenue: 0, qty: 0 };
      authorMap[item.author].revenue += item.revenue;
      authorMap[item.author].qty += item.qty;
    });

    const topBooks = Object.values(bookMap).sort((a, b) => b.qty - a.qty).slice(0, 5);
    const topAuthors = Object.values(authorMap).sort((a, b) => b.revenue - a.revenue).slice(0, 5);

    res.json({
      totalRevenue,
      totalUnits,
      channelBreakdown: channelMap,
      topBooks,
      topAuthors,
      ledger
    });

  } catch (err) {
    console.error('[GET sales analytics]', err);
    res.status(500).json({ error: 'Failed to fetch sales analytics' });
  }
});

// Helper to notify author when their proposed event is approved or rejected
const notifyAuthorOfEventProposalDecision = async (existingEvent, newStatus) => {
  if (!existingEvent || existingEvent.status !== 'Pending Approval' || !existingEvent.description) return;
  if (!['Upcoming', 'Rejected', 'Live'].includes(newStatus)) return;

  const emailMatch = existingEvent.description.match(/\[Author Email:\s*(.*?)\]/i);
  const proposerMatch = existingEvent.description.match(/\[Proposed by Author:\s*(.*?)\]/i);
  
  const proposerName = proposerMatch ? proposerMatch[1].trim() : 'Author';
  let authorEmail = emailMatch ? emailMatch[1].trim() : null;

  if (!authorEmail) {
    const author = await prisma.author.findFirst({
      where: {
        OR: [
          { name: proposerName },
          { email: proposerName }
        ]
      }
    });
    if (author) authorEmail = author.email;
  }

  const isApproved = newStatus === 'Upcoming' || newStatus === 'Live';
  const statusLabel = isApproved ? 'Approved ✅' : 'Declined ❌';
  const notifMessage = `Your event proposal "${existingEvent.name}" has been ${isApproved ? 'approved' : 'rejected'} by the admin. ${isApproved ? 'It is now listed as an Upcoming event.' : 'Please contact the admin team for further details.'}`;

  try {
    // In-app notification to the author
    await prisma.notification.create({
      data: { message: notifMessage, target: proposerName }
    });
  } catch (e) {
    console.error('In-app notification creation failed:', e);
  }

  if (authorEmail && typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
    const emailContent = emailWrap(
      `Event Proposal ${statusLabel}`,
      `<p>Dear <strong>${proposerName}</strong>,</p>
       <p>Your event proposal <strong>"${existingEvent.name}"</strong> has been reviewed by the Pune Authors' Association admin team.</p>
       <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px;">
         <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px; width: 35%;">Event Name</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;"><strong>${existingEvent.name}</strong></td></tr>
         <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Proposed Date</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${existingEvent.date || 'TBA'}</td></tr>
         <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Location / Venue</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${existingEvent.location || 'TBA'}</td></tr>
         <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Decision</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;"><span style="display: inline-block; background: ${isApproved ? '#16a34a' : '#ef4444'}; color: #fff; font-size: 12px; font-weight: 700; padding: 4px 12px; border-radius: 20px;">${isApproved ? 'Approved / Upcoming' : 'Declined'}</span></td></tr>
       </table>
       ${isApproved
        ? `<p style="color:#16a34a;font-weight:bold;">Congratulations! Your event has been approved and is now listed on the platform. You will be notified when registrations open.</p>`
        : `<p>Thank you for submitting your proposal. Unfortunately, this proposal could not be accommodated on our calendar at this time. Please reach out to the admin team if you have any questions or would like to propose alternative dates.</p>`
      }
      <p>Warm regards,<br><strong>Pune Authors' Association</strong></p>`
    );
    await sendNotificationEmail(authorEmail, `Event Proposal ${statusLabel}: "${existingEvent.name}" - Pune Authors' Association`, emailContent).catch(err => {
      console.error('[Event proposal status email] Failed:', err.message);
    });
  }
};

// Author Event Proposal
router.post('/api/author/propose-event', verifyToken, upload.single('banner'), async (req, res) => {
  try {
    const { name, location, date, duration, eventType, description, startTime, endTime, registrationFee, feeType } = req.body;

    // Fetch author info
    const author = await prisma.author.findFirst({ where: { userId: req.user.id } });
    let authorName = author ? author.name : null;
    let authorEmail = author ? author.email : null;

    if (!authorEmail) {
      const user = await prisma.user.findUnique({ where: { id: req.user.id } });
      if (user) {
        authorEmail = user.email;
        if (!authorName) authorName = user.name;
      }
    }
    if (!authorName) authorName = req.user.email || 'Author';
    if (!authorEmail) authorEmail = req.user.email;

    const eventDesc = `[Proposed by Author: ${authorName}] [Author Email: ${authorEmail}]
${description || ''}`;

    let bannerUrl = null;
    if (req.file) {
      bannerUrl = `/uploads/${req.file.filename}`;
    }

    const event = await prisma.event.create({
      data: {
        name: name || 'Untitled Event',
        location: location || '',
        date: date || '',
        duration: duration || '',
        eventType: eventType || 'Other',
        description: eventDesc,
        startTime: startTime || null,
        endTime: endTime || null,
        registrationFee: registrationFee ? parseFloat(registrationFee) : 0,
        feeType: feeType || 'Per Author',
        bannerUrl,
        status: 'Pending Approval',
        commissionFlat: 0,
        commissionPercent: 0,
      }
    });

    // Send email notifications to Admin and Author
    if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
      try {
        const adminEmail = typeof getAdminEmails === 'function' ? getAdminEmails() : 'info@puneauthorsassociation.com';

        const adminContent = `
          <p>A new event proposal has been submitted by an author on the platform.</p>
          <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px;">
            <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px; width: 35%;">Event Name</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;"><strong>${event.name}</strong></td></tr>
            <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Proposed By</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${authorName} (${authorEmail || 'N/A'})</td></tr>
            <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Event Type</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${eventType || 'Other'}</td></tr>
            <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Proposed Date</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${date || 'TBA'}</td></tr>
            <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Location / Venue</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${location || 'TBA'}</td></tr>
            ${duration ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Duration</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${duration}</td></tr>` : ''}
            ${registrationFee ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Registration Fee</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">₹${registrationFee} (${feeType || 'Per Author'})</td></tr>` : ''}
            ${description ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Description</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${description}</td></tr>` : ''}
          </table>
          <p>Please log in to the admin portal to review and manage this proposed event.</p>
        `;
        sendNotificationEmail(adminEmail, `New Event Proposed: ${event.name} by ${authorName}`, emailWrap("New Event Proposed", adminContent));

        if (authorEmail) {
          const authorContent = `
            <p>Dear ${authorName},</p>
            <p>Thank you for submitting a proposal for the event <strong>"${event.name}"</strong> to the Pune Authors' Association.</p>
            <p>Here are the details of your proposal:</p>
            <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px;">
              <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px; width: 35%;">Event Name</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;"><strong>${event.name}</strong></td></tr>
              <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Event Type</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${eventType || 'Other'}</td></tr>
              <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Proposed Date</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${date || 'TBA'}</td></tr>
              <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Location / Venue</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${location || 'TBA'}</td></tr>
              ${duration ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Duration</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${duration}</td></tr>` : ''}
              ${registrationFee ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Registration Fee</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">₹${registrationFee} (${feeType || 'Per Author'})</td></tr>` : ''}
              ${description ? `<tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Description</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;">${description}</td></tr>` : ''}
              <tr><th style="background: #f0f4ff; color: #1a1a2e; text-align: left; padding: 10px 14px;">Status</th><td style="padding: 10px 14px; border-bottom: 1px solid #f0f0f4;"><span style="display: inline-block; background: #f59e0b; color: #fff; font-size: 12px; font-weight: 700; padding: 4px 12px; border-radius: 20px;">Pending Admin Review</span></td></tr>
            </table>
            <p>Your proposal is currently <strong>Pending Admin Review</strong>. We will review it shortly and notify you once a decision is made.</p>
            <p>Warm regards,<br><strong>Pune Authors' Association</strong></p>
          `;
          sendNotificationEmail(authorEmail, `Event Proposal Confirmation: ${event.name} - Pune Authors' Association`, emailWrap("Event Proposal Submitted", authorContent));
        }
      } catch (mailErr) {
        console.error("Error sending propose-event emails:", mailErr);
      }
    }

    res.json(event);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to propose event' });
  }
});

// Admin Event Status Update (Approve/Reject)
router.put('/api/admin/events/:id/status', verifyToken, isAdmin, async (req, res) => {
  try {
    const eventId = parseInt(req.params.id);
    const { status } = req.body;

    if (!['Upcoming', 'Rejected', 'Past', 'Legacy Archive', 'Live'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }

    // Get the event before updating to check if it was Pending Approval
    const existingEvent = await prisma.event.findUnique({ where: { id: eventId } });

    const updatedEvent = await prisma.event.update({
      where: { id: eventId },
      data: { status }
    });

    if (existingEvent && status !== existingEvent.status) {
      await notifyAuthorOfEventProposalDecision(existingEvent, status);
    }

    res.json(updatedEvent);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to update event status' });
  }
});


const carouselDir = path.join(__dirname, '../uploads/carousel');
if (!fs.existsSync(carouselDir)) fs.mkdirSync(carouselDir, { recursive: true });

// Get all carousel images
router.get('/api/carousel', (req, res) => {
  try {
    const files = fs.readdirSync(carouselDir).filter(f => f.match(/\.(jpg|jpeg|png|webp|gif)$/i));

    let order = [];
    const orderPath = path.join(carouselDir, 'order.json');
    if (fs.existsSync(orderPath)) {
      order = JSON.parse(fs.readFileSync(orderPath));
    }

    files.sort((a, b) => {
      let indexA = order.indexOf(a);
      let indexB = order.indexOf(b);
      if (indexA === -1) indexA = 999;
      if (indexB === -1) indexB = 999;
      return indexA - indexB;
    });

    const images = files.map(f => ({
      id: f,
      url: `/uploads/carousel/${f}`
    }));
    res.json(images);
  } catch (err) {
    console.error('Carousel fetch error:', err);
    res.status(500).json({ error: 'Failed to fetch carousel' });
  }
});

// Reorder carousel images
router.post('/api/admin/carousel/reorder', verifyToken, isAdmin, (req, res) => {
  try {
    const { order } = req.body;
    const orderPath = path.join(carouselDir, 'order.json');
    fs.writeFileSync(orderPath, JSON.stringify(order));
    res.json({ success: true });
  } catch (err) {
    console.error('Carousel reorder error:', err);
    res.status(500).json({ error: 'Failed to reorder carousel' });
  }
});

// Upload carousel image
router.post('/api/admin/carousel', verifyToken, isAdmin, upload.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file' });
  try {
    const tempPath = req.file.path;
    const destPath = path.join(carouselDir, req.file.filename);
    fs.renameSync(tempPath, destPath);
    res.json({ success: true, url: `/uploads/carousel/${req.file.filename}` });
  } catch (err) {
    res.status(500).json({ error: 'Upload failed' });
  }
});

// Delete carousel image
router.delete('/api/admin/carousel/:filename', verifyToken, isAdmin, (req, res) => {
  try {
    const filepath = path.join(carouselDir, req.params.filename);
    if (fs.existsSync(filepath)) fs.unlinkSync(filepath);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Delete failed' });
  }
});

// Upload pre-generated Catalogue PDF for Buyer Portal (Admin)
router.post('/api/admin/catalogue-pdf', verifyToken, isAdmin, upload.single('pdf'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  try {
    const tempPath = req.file.path;
    const destPath = path.join(__dirname, '../uploads/catalogue.pdf');
    if (!fs.existsSync(path.dirname(destPath))) {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
    }
    if (fs.existsSync(destPath)) {
      fs.unlinkSync(destPath);
    }
    fs.renameSync(tempPath, destPath);
    res.json({ success: true, url: `/uploads/catalogue.pdf` });
  } catch (err) {
    console.error('[Upload Catalogue PDF]', err);
    res.status(500).json({ error: 'Upload failed' });
  }
});

// Upload pre-generated Catalogue PDF (Public fallback for first time only)
router.post('/api/public/catalogue-pdf', upload.single('pdf'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  try {
    const destPath = path.join(__dirname, '../uploads/catalogue.pdf');
    // Security check: Only allow public upload if the file doesn't already exist!
    if (fs.existsSync(destPath)) {
      fs.unlinkSync(req.file.path); // Delete the uploaded temp file
      return res.status(403).json({ error: 'Catalogue already exists. Only admins can overwrite.' });
    }

    const tempPath = req.file.path;
    if (!fs.existsSync(path.dirname(destPath))) {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
    }
    fs.renameSync(tempPath, destPath);
    res.json({ success: true, url: `/uploads/catalogue.pdf` });
  } catch (err) {
    console.error('[Public Upload Catalogue PDF]', err);
    res.status(500).json({ error: 'Upload failed' });
  }
});

router.delete('/api/admin/catalogue-pdf', verifyToken, isAdmin, (req, res) => {
  try {
    const destPath = path.join(__dirname, '../uploads/catalogue.pdf');
    if (fs.existsSync(destPath)) {
      fs.unlinkSync(destPath);
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Delete failed' });
  }
});

// ----------------------------------------------------

// ── SYSTEM SETTINGS ────────────────────────────────────────────────────────────

router.get('/api/admin/settings', verifyToken, isAdmin, async (req, res) => {
  try {
    const settings = await prisma.systemSetting.findMany();
    const settingsMap = {};
    settings.forEach(s => settingsMap[s.key] = s.value);
    res.json(settingsMap);
  } catch (error) {
    console.error("Failed to fetch settings:", error);
    res.status(500).json({ error: 'Failed to fetch settings' });
  }
});

router.post('/api/admin/settings', verifyToken, isAdmin, async (req, res) => {
  try {
    const settings = req.body;

    // Process each key-value pair and upsert in the database
    const updates = Object.entries(settings).map(async ([key, value]) => {
      if (value === null || value === undefined || value === '') {
        // If empty, delete the setting so it falls back to dynamic
        return prisma.systemSetting.deleteMany({ where: { key } }).catch(() => { });
      } else {
        return prisma.systemSetting.upsert({
          where: { key },
          update: { value: String(value) },
          create: { key, value: String(value) }
        });
      }
    });

    await Promise.all(updates);

    // Clear public stats cache
    invalidateCache('public-stats');

    res.json({ success: true });
  } catch (error) {
    console.error("Failed to save settings:", error);
    res.status(500).json({ error: 'Failed to save settings' });
  }
});


// ── AUTHOR INVITATIONS MODULE ───────────────────────────────────────────────

// Public: Get all approved authors for discovery
router.get('/api/public/authors', async (req, res) => {
  try {
    const authors = await prisma.author.findMany({
      where: { status: { in: ['Active', 'Added New Book', 'Edited'] }, isArchived: false },
      include: {
        books: { where: { status: 'Approved', isArchived: false } },
        eventAuthors: { include: { event: true } }
      },
      orderBy: { name: 'asc' }
    });
    res.json(authors);
  } catch (error) {
    console.error("Failed to fetch public authors:", error);
    res.status(500).json({ error: 'Failed to fetch authors' });
  }
});

// Public: Get single author profile
router.get('/api/public/authors/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const author = await prisma.author.findUnique({
      where: { id },
      include: {
        books: { where: { status: 'Approved', isArchived: false } },
        eventAuthors: { include: { event: true } }
      }
    });
    if (!author || !['Active', 'Added New Book', 'Edited'].includes(author.status) || author.isArchived) return res.status(404).json({ error: 'Author not found' });
    res.json(author);
  } catch (error) {
    console.error("Failed to fetch author profile:", error);
    res.status(500).json({ error: 'Failed to fetch author profile' });
  }
});

// Public: Submit an invitation
router.post('/api/author-invitation', async (req, res) => {
  try {
    const invitation = await prisma.authorInvitation.create({
      data: {
        ...req.body,
        status: 'Sent to Author'
      }
    });

    try {
      const author = await prisma.author.findUnique({
        where: { id: parseInt(req.body.authorId) }
      });
      if (author && author.email) {
        const subject = `New Event Invitation: "${req.body.eventTitle}"`;
        const emailContent = `
          <p>Hello <strong>${author.name}</strong>,</p>
          <p>You have received a new event invitation from <strong>${req.body.customerName}</strong>${req.body.organizationName ? ` (${req.body.organizationName})` : ''}.</p>
          
          <h3>Event Specifications</h3>
          <ul>
            <li><strong>Event Type:</strong> ${req.body.eventType}</li>
            <li><strong>Event Title:</strong> ${req.body.eventTitle}</li>
            <li><strong>Date:</strong> ${req.body.eventDate} ${req.body.eventTime ? `at ${req.body.eventTime}` : ''}</li>
            <li><strong>Venue:</strong> ${req.body.venue}</li>
          </ul>
          
          <h3>Organizer Contact Details</h3>
          <ul>
            <li><strong>Name:</strong> ${req.body.customerName}</li>
            <li><strong>Email:</strong> ${req.body.customerEmail}</li>
            <li><strong>Phone:</strong> ${req.body.customerPhone}</li>
          </ul>
          
          <p>Please log in to your PAA Author Dashboard and navigate to the <strong>Invitations</strong> section to view full details and respond (Accept/Decline).</p>
        `;
        if (typeof sendNotificationEmail === 'function' && typeof emailWrap === 'function') {
          sendNotificationEmail(author.email, subject, emailWrap("Event Invitation", emailContent)).catch(err => {
            console.error("Failed to send invitation email:", err);
          });

          const { getAdminEmails } = require('../utils/email');
          if (typeof getAdminEmails === 'function') {
            const adminSubject = `New Event Invitation Submitted to ${author.name}`;
            const adminContentHtml = `
              <p>An event invitation has been sent to author <strong>${author.name}</strong>.</p>
              <p><strong>Organizer:</strong> ${req.body.customerName} (${req.body.customerEmail})</p>
              <p><strong>Event:</strong> ${req.body.eventTitle} (${req.body.eventType})</p>
              <p>Please check the admin dashboard for full details.</p>
            `;
            sendNotificationEmail(getAdminEmails(), adminSubject, emailWrap("New Event Invitation", adminContentHtml)).catch(err => {
              console.error("Failed to send admin invitation email:", err);
            });
          }
        }
      }
    } catch (emailErr) {
      console.error("Error sending email notification:", emailErr);
    }

    res.json({ success: true, invitation });
  } catch (error) {
    console.error("Failed to submit invitation:", error);
    res.status(500).json({ error: 'Failed to submit invitation' });
  }
});

// Admin: Get all invitations
router.get('/api/admin/invitations', verifyToken, isAdmin, async (req, res) => {
  try {
    const invitations = await prisma.authorInvitation.findMany({
      include: { author: { select: { name: true, photoUrl: true, email: true } } },
      orderBy: { createdAt: 'desc' }
    });
    res.json(invitations);
  } catch (error) {
    console.error("Failed to fetch admin invitations:", error);
    res.status(500).json({ error: 'Failed to fetch invitations' });
  }
});

// Admin: Update invitation status
router.put('/api/admin/invitations/:id/status', verifyToken, isAdmin, async (req, res) => {
  try {
    const { status, adminRemarks } = req.body;
    const invitation = await prisma.authorInvitation.update({
      where: { id: parseInt(req.params.id) },
      data: { status, adminRemarks }
    });
    res.json({ success: true, invitation });
  } catch (error) {
    console.error("Failed to update invitation status:", error);
    res.status(500).json({ error: 'Failed to update invitation status' });
  }
});

// Author: Get invitations assigned to them
router.get('/api/author/invitations', verifyToken, async (req, res) => {
  try {
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(404).json({ error: 'Author profile not found' });

    const invitations = await prisma.authorInvitation.findMany({
      where: {
        authorId: author.id,
        status: { in: ['Sent to Author', 'Accepted by Author', 'Rejected by Author', 'Completed'] }
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json(invitations);
  } catch (error) {
    console.error("Failed to fetch author invitations:", error);
    res.status(500).json({ error: 'Failed to fetch invitations' });
  }
});

// Author: Respond to invitation
router.put('/api/author/invitations/:id/respond', verifyToken, async (req, res) => {
  try {
    const { status } = req.body;
    const author = await prisma.author.findUnique({ where: { email: req.user.email } });
    if (!author) return res.status(404).json({ error: 'Author profile not found' });

    // ensure author owns this invitation
    const inv = await prisma.authorInvitation.findUnique({ where: { id: parseInt(req.params.id) } });
    if (!inv || inv.authorId !== author.id) return res.status(403).json({ error: 'Forbidden' });

    if (!['Accepted by Author', 'Rejected by Author'].includes(status)) {
      return res.status(400).json({ error: 'Invalid response status' });
    }

    const invitation = await prisma.authorInvitation.update({
      where: { id: parseInt(req.params.id) },
      data: { status }
    });
    res.json({ success: true, invitation });
  } catch (error) {
    console.error("Failed to respond to invitation:", error);
    res.status(500).json({ error: 'Failed to respond to invitation' });
  }
});

// Admin: Global POS Checkout
router.post('/api/admin/pos/checkout', verifyToken, async (req, res) => {
  try {
    if ((req.user.role || '').toUpperCase() !== 'ADMIN') return res.status(403).json({ error: 'Forbidden' });
    
    const { cart, paymentMethod, paymentMethods, eventId } = req.body;
    if (!cart || cart.length === 0) return res.status(400).json({ error: 'No items in cart' });
    if (!eventId) return res.status(400).json({ error: 'Event ID is required' });
    
    const targetEventId = parseInt(eventId);

    const bookIds = cart.map(i => i.bookId);
    const books = await prisma.book.findMany({ where: { id: { in: bookIds } } });
    const bookMap = {};
    books.forEach(b => bookMap[b.id] = b);

    const authorCarts = {};
    for (const item of cart) {
      const b = bookMap[item.bookId];
      if (!b) continue;
      if (!authorCarts[b.authorId]) authorCarts[b.authorId] = [];
      authorCarts[b.authorId].push({
        bookId: b.id,
        quantity: parseInt(item.quantity),
        price: b.mrp
      });
    }

    await prisma.$transaction(async (tx) => {
      for (const [authorIdStr, items] of Object.entries(authorCarts)) {
        const authorId = parseInt(authorIdStr);

        const ea = await tx.eventAuthor.findFirst({ where: { eventId: targetEventId, authorId } });
        if (!ea) {
          await tx.eventAuthor.create({ data: { eventId: targetEventId, authorId, optInStatus: 'Approved' } });
        }

        for (const item of items) {
          const eb = await tx.eventBook.findFirst({ where: { eventId: targetEventId, authorId, bookId: item.bookId } });
          if (!eb) {
            await tx.eventBook.create({
              data: { eventId: targetEventId, authorId, bookId: item.bookId, listedStock: item.quantity, soldStock: item.quantity }
            });
          } else {
            await tx.eventBook.update({
              where: { id: eb.id },
              data: { soldStock: { increment: item.quantity }, listedStock: { increment: item.quantity } }
            });
          }
        }

        const allowedMethods = ['UPI', 'Cash', 'Card'];
        const overrideMethod =
          paymentMethods && typeof paymentMethods === 'object'
            ? paymentMethods[authorId] || paymentMethods[String(authorId)]
            : null;
        const resolvedMethod = allowedMethods.includes(overrideMethod)
          ? overrideMethod
          : allowedMethods.includes(paymentMethod)
            ? paymentMethod
            : 'UPI';

        const totalAmount = items.reduce((sum, item) => sum + (item.quantity * item.price), 0);
        await tx.posOrder.create({
          data: {
            authorId,
            eventId: targetEventId,
            totalAmount,
            paymentMethod: resolvedMethod,
            paymentStatus: 'CONFIRMED',
            saleSource: 'ADMIN_POS',
            items: {
              create: items.map(i => ({ bookId: i.bookId, quantity: i.quantity, price: i.price }))
            }
          }
        });
      }
    });

    const affectedAuthorIds = Object.keys(authorCarts).map(id => parseInt(id)).filter(id => !isNaN(id));
    if (affectedAuthorIds.length > 0) {
      const affectedAuthors = await prisma.author.findMany({
        where: { id: { in: affectedAuthorIds } },
        select: { email: true }
      });
      affectedAuthors.forEach(a => {
        if (a.email) {
          invalidateCache(`author:dashboard:${a.email}`);
          invalidateCache(`author:events:${a.email}`);
        }
      });
    }
    invalidateCache('admin:dashboard-stats');
    invalidateCache('author:group-analytics');

    res.json({ success: true, message: 'Global checkout successful' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Global checkout failed' });
  }
});

module.exports = router;


// Cache invalidation tick

// Cache invalidation tick 2

// Cache invalidation tick 3
