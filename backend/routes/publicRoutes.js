import crypto from 'node:crypto';
import express from 'express';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { Config } from '../models/Config.js';
import { getJwtSecret } from '../config/jwt.js';
import { Trainee } from '../models/Trainee.js';
import { Otp } from '../models/Otp.js';
import { User } from '../models/User.js';
import { Leave } from '../models/Leave.js';
import { OutingVacate } from '../models/OutingVacate.js';
import { Remark } from '../models/Remark.js';
import { Attendance } from '../models/Attendance.js';
import { bumpRev } from '../models/Meta.js';
import { DEFAULT_CONFIG, withDefaults } from '../defaults.js';
import { currentTimeStr, formatDurationMs, nextId, parseIstDateTime, todayStr } from '../utils/dates.js';
import { addThreeCalendarMonths } from '../utils/validity.js';
import {
  getEffectiveApplicationStatus,
  isActiveOutTransaction,
  isBlockingActiveApplication,
} from '../utils/applicationStatus.js';
import { calculateDuration, getNextRecordId } from './recordsRoutes.js';
import {
  sendApprovalRequestEmail,
  sendRegistrationOtpEmail,
  sendRegistrationConfirmationEmail,
  sendApprovalRequestNotification,
  getAdminNotificationEmail,
} from '../services/emailService.js';
import { uploadTraineePhoto, getPhotoStreamFromDrive, parsePhotoData } from '../services/googleDriveService.js';
import {
  isValidEmail,
  isValidGmail,
  isValidPassword,
  isValidMobile,
  isValidGuardianContact,
  isValidAadhaar,
} from '../utils/validators.js';
import {
  encryptAadhaar,
  maskAadhaar,
  hashAadhaar,
} from '../utils/encryption.js';

const router = express.Router();

function maskEmail(email) {
  if (!email || typeof email !== 'string') return '***';
  const parts = email.split('@');
  if (parts.length !== 2) return '***';
  const name = parts[0];
  const domain = parts[1];
  const visible = name.slice(0, 2);
  return `${visible}***@${domain}`;
}

const getSecret = () => getJwtSecret();

function escapeRegex(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { error: 'Too many registration requests. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: { error: 'Too many OTP requests. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const qrLookupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  message: { error: 'Too many Trainee ID lookups. Please wait a few minutes and try again.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const qrSubmitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { error: 'Too many QR form submissions. Please wait a few minutes and try again.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const INDIAN_STATES_AND_UTS = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa',
  'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala',
  'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland',
  'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura',
  'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi', 'Jammu and Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry',
];

function normalizeIndianState(rawState) {
  const clean = String(rawState || '').trim();
  if (!clean) return '';
  const match = INDIAN_STATES_AND_UTS.find((s) => s.toLowerCase() === clean.toLowerCase());
  return match || clean;
}

function isValidIndianState(rawState) {
  const clean = String(rawState || '').trim();
  if (!clean) return false;
  return INDIAN_STATES_AND_UTS.some((s) => s.toLowerCase() === clean.toLowerCase());
}

function normalizeFoodPreference(rawFood) {
  const upper = String(rawFood || '').trim().toUpperCase();
  if (!upper) return 'VEG';
  if (upper === 'NON-VEG' || upper === 'NON VEG' || upper === 'NONVEG') return 'NON-VEG';
  if (upper === 'VEG') return 'VEG';
  return upper;
}

async function getConfig() {
  try {
    if (mongoose.connection.readyState === 1) {
      const configDoc = await Config.findOne({ key: 'main' }).lean();
      return withDefaults(configDoc || DEFAULT_CONFIG);
    }
  } catch (err) {
    console.warn('[Public Config] Falling back to default config:', err.message);
  }
  return withDefaults(DEFAULT_CONFIG);
}

router.get('/public', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const config = await getConfig();
    const cfg = config;
    return res.json({
      appName: config.appName,
      appSub: config.appSub,
      logo: config.logo,
      theme: config.theme,
      customFields: config.customFields,
      registrationOpen: config.registrationOpen,
      frontendUrl: (process.env.FRONTEND_URL || '').trim().replace(/\/+$/, ''),
      emailVerificationControl: {
        registrationOtp: config.emailVerificationControl?.registrationOtp !== false,
        emailVerification: config.emailVerificationControl?.emailVerification !== false,
      },
    });
  } catch (err) {
    console.warn('[Public Route Error] Gracefully falling back to default config:', err.message);
    return res.json({
      appName: DEFAULT_CONFIG.appName,
      appSub: DEFAULT_CONFIG.appSub,
      logo: DEFAULT_CONFIG.logo,
      theme: DEFAULT_CONFIG.theme,
      customFields: DEFAULT_CONFIG.customFields,
      registrationOpen: DEFAULT_CONFIG.registrationOpen,
      frontendUrl: (process.env.FRONTEND_URL || '').trim().replace(/\/+$/, ''),
      emailVerificationControl: {
        registrationOtp: DEFAULT_CONFIG.emailVerificationControl?.registrationOtp !== false,
        emailVerification: DEFAULT_CONFIG.emailVerificationControl?.emailVerification !== false,
      },
    });
  }
});

// ---------------- Public Digital ID Card Verification (No Sensitive Data Exposed) ----------------
router.get('/public/verify/:traineeId', async (req, res) => {
  try {
    const rawId = String(req.params.traineeId || '').trim();
    if (!rawId) {
      return res.status(400).json({ error: 'Trainee ID is required.' });
    }

    const cleanId = rawId.toUpperCase();
    const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(`^${escapeRegex(rawId)}$`, 'i');

    const trainee = await Trainee.findOne({
      $or: [
        { traineeId: cleanId },
        { qrId: cleanId },
        { hostelId: cleanId },
        { traineeId: rx },
        { qrId: rx },
        { hostelId: rx },
      ],
    }).lean();

    if (!trainee) {
      return res.status(404).json({ error: 'Trainee not found or invalid QR code.' });
    }

    const config = await getConfig();

    // Permitted public details only - NEVER expose aadhar number or internal password hashes
    return res.json({
      ok: true,
      appName: config.appName,
      appSub: config.appSub,
      logo: config.logo,
      trainee: {
        traineeId: trainee.traineeId || '',
        hostelId: trainee.hostelId || '',
        qrId: trainee.qrId || '',
        name: trainee.name,
        photo: trainee.photo || '',
        email: trainee.email || '—',
        mobile: trainee.mobile || '—',
        guardianName: trainee.guardianName || '—',
        guardianContact: trainee.guardianContact || '—',
        gender: trainee.gender || '—',
        dob: trainee.dob || '—',
        qualification: trainee.qualification || 'Trainee',
        hostel: trainee.hostel || 'Hostel Campus',
        roomNo: trainee.roomNo || 'Unallocated',
        joiningDate: trainee.joiningDate || '—',
        freeStayExpiryDate: trainee.freeStayExpiryDate || '—',
        hostelStatus: trainee.hostelStatus || 'ACTIVE',
        approvalStatus: trainee.approvalStatus || 'APPROVED',
        verified: trainee.approvalStatus === 'APPROVED' && trainee.hostelStatus !== 'REJECTED',
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ---------------- Safe Photo Delivery (CORS Enabled for ID Cards & Canvas) ----------------
const serveTraineePhoto = async (req, res) => {
  try {
    const rawId = String(req.params.traineeId || '').trim();
    if (!rawId) return res.status(400).send('Trainee ID is required.');

    const cleanId = rawId.toUpperCase();
    const rx = new RegExp(`^${escapeRegex(rawId)}$`, 'i');
    const trainee = await Trainee.findOne({
      $or: [
        { traineeId: rawId },
        { traineeId: cleanId },
        { qrId: rawId },
        { qrId: cleanId },
        { hostelId: rawId },
        { hostelId: cleanId },
        { traineeId: rx },
        { qrId: rx },
        { hostelId: rx },
      ],
    }).lean();

    if (!trainee) return res.status(404).send('Trainee not found.');

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Cache-Control', 'public, max-age=86400');

    // 1. If photo is stored in Google Drive
    if (trainee.photoDriveId) {
      const stream = await getPhotoStreamFromDrive(trainee.photoDriveId);
      if (stream) {
        res.setHeader('Content-Type', trainee.photoDriveMimeType || 'image/jpeg');
        return stream.pipe(res);
      }
    }

    // 2. If photo is stored as base64 in MongoDB (with or without data: prefix)
    if (trainee.photo && (trainee.photo.startsWith('data:') || /^(\/9j\/|iVBORw0KGgo|UklGR|R0lGOD)/.test(trainee.photo.trim()))) {
      const parsed = parsePhotoData(trainee.photo.trim());
      if (parsed && parsed.buffer?.length > 0) {
        res.setHeader('Content-Type', parsed.mimeType || 'image/jpeg');
        return res.send(parsed.buffer);
      }
    }

    // 3. If photo is a Google Drive URL or external HTTP(S) URL, proxy safely so frontend canvas export is never blocked by CORS
    const urlCandidate = (trainee.photo && /^https?:\/\//i.test(trainee.photo))
      ? trainee.photo
      : (trainee.photoDriveUrl && /^https?:\/\//i.test(trainee.photoDriveUrl) ? trainee.photoDriveUrl : '');

    if (urlCandidate) {
      const driveMatch = urlCandidate.match(/(?:\/d\/|[?&]id=)([a-zA-Z0-9_-]{10,})/);
      if (driveMatch && driveMatch[1]) {
        const stream = await getPhotoStreamFromDrive(driveMatch[1]);
        if (stream) {
          res.setHeader('Content-Type', trainee.photoDriveMimeType || 'image/jpeg');
          return stream.pipe(res);
        }
      }
      const fetchTargets = driveMatch?.[1]
        ? [
            `https://drive.google.com/uc?export=download&id=${driveMatch[1]}`,
            `https://drive.google.com/thumbnail?id=${driveMatch[1]}&sz=w1000`,
          ]
        : [urlCandidate];
      for (const fetchTarget of fetchTargets) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 8000);
          const upstream = await fetch(fetchTarget, { signal: controller.signal });
          clearTimeout(timer);
          if (upstream.ok) {
            const ct = upstream.headers.get('content-type') || 'image/jpeg';
            if (ct.startsWith('image/') || ct === 'application/octet-stream') {
              const buf = Buffer.from(await upstream.arrayBuffer());
              if (buf.length > 0) {
                res.setHeader('Content-Type', ct === 'application/octet-stream' ? 'image/jpeg' : ct);
                return res.send(buf);
              }
            }
          }
        } catch {
          // Try next target
        }
      }
    }

    return res.status(404).send('No photograph available for this trainee.');
  } catch (err) {
    return res.status(500).send(err.message);
  }
};

router.get('/public/photo/:traineeId', serveTraineePhoto);
router.get('/trainees/:traineeId/photo', serveTraineePhoto);

// ---------------- Check Trainee ID Availability ----------------
const checkTraineeIdHandler = async (req, res) => {
  try {
    const rawId = String((req.method === 'GET' ? req.query.traineeId : req.body?.traineeId) || '').trim();
    const excludeId = String((req.method === 'GET' ? req.query.excludeId : req.body?.excludeId) || '').trim();
    if (!rawId) {
      return res.json({ available: true, message: '' });
    }

    const cleanId = rawId.toUpperCase();
    const query = {
      traineeId: { $regex: new RegExp(`^${escapeRegex(cleanId)}$`, 'i') },
    };
    if (excludeId) {
      if (mongoose.Types.ObjectId.isValid(excludeId)) {
        query._id = { $ne: excludeId };
      } else {
        query.$and = [
          { traineeId: { $ne: excludeId } },
          { qrId: { $ne: excludeId } },
        ];
      }
    }

    const exists = await Trainee.findOne(query).lean();

    if (exists) {
      return res.json({
        available: false,
        error: 'This Trainee ID is already assigned to another trainee.',
      });
    }

    return res.json({
      available: true,
      message: 'Trainee ID is available.',
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};

router.get('/public/check-trainee-id', checkTraineeIdHandler);
router.post('/public/check-trainee-id', checkTraineeIdHandler);

// ---------------- Send Registration Email OTP ----------------
router.post('/public/send-otp', otpLimiter, async (req, res) => {
  try {
    const config = await getConfig();
    if (config.emailVerificationControl?.registrationOtp === false) {
      return res.status(400).json({
        ok: false,
        error: 'Registration OTP authentication is currently disabled by Super Admin configuration.',
        code: 'OTP_DISABLED',
      });
    }

    const { email } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();

    if (!cleanEmail || !isValidGmail(cleanEmail)) {
      return res.status(400).json({ error: 'Email must be a valid email ending with gmail.com.' });
    }

    // Check if email already registered with an active trainee
    const existingTrainee = await Trainee.findOne({ email: cleanEmail }).lean();
    if (existingTrainee) {
      return res.status(409).json({ error: 'This email is already registered with another trainee.' });
    }

    // Cooldown check: 60 seconds
    const recentOtp = await Otp.findOne({
      identifier: cleanEmail,
      type: 'trainee-registration',
      used: false,
      createdAt: { $gt: new Date(Date.now() - 60 * 1000) },
    }).lean();

    if (recentOtp) {
      const waitSeconds = Math.max(1, Math.ceil((new Date(recentOtp.createdAt).getTime() + 60 * 1000 - Date.now()) / 1000));
      return res.status(429).json({ error: `Please wait ${waitSeconds} seconds before requesting a new OTP.` });
    }

    // Generate cryptographically secure 4-digit numeric OTP (1000 - 9999)
    const otpCode = String(crypto.randomInt(1000, 10000));
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes

    // Hash OTP before storing for security
    const hashedOtp = await bcrypt.hash(otpCode, 10);

    // Invalidate prior unused registration OTPs for this email
    await Otp.updateMany(
      { identifier: cleanEmail, type: 'trainee-registration', used: false },
      { $set: { used: true } }
    );

    // Save new OTP
    const newOtpDoc = await Otp.create({
      userId: 'anonymous',
      identifier: cleanEmail,
      otp: hashedOtp,
      type: 'trainee-registration',
      expiresAt,
    });

    console.log(`[OTP Generated] 4-digit code created for ${maskEmail(cleanEmail)} (expires in 5 min)`);
    console.log(`[OTP Dispatched] Code dispatched to ${maskEmail(cleanEmail)}`);

    // Dispatch email
    const emailResult = await sendRegistrationOtpEmail({ email: cleanEmail, otp: otpCode });

    if (!emailResult || !emailResult.ok) {
      // Invalidate the created OTP so the user is not locked out by cooldown
      await Otp.deleteOne({ _id: newOtpDoc._id });

      const isUnconfigured = emailResult?.status === 'DEV_SIMULATED' && process.env.NODE_ENV === 'production';
      const errMsg = isUnconfigured
        ? 'Email service is not configured on the server. Please contact hostel administration.'
        : (emailResult?.error || 'Failed to deliver verification email. Please check your email address and try again.');

      console.error(`[OTP Dispatch Failed] Could not deliver to ${maskEmail(cleanEmail)}: ${emailResult?.error || 'Unknown dispatch error'}`);
      return res.status(400).json({
        ok: false,
        error: errMsg,
        code: 'OTP_DELIVERY_FAILED',
      });
    }

    console.log(`[OTP Dispatch Success] Delivered to ${maskEmail(cleanEmail)}`);
    return res.json({ ok: true, message: 'OTP sent successfully to your email.' });
  } catch (err) {
    console.error('[OTP Route Error]', err.message);
    return res.status(500).json({ error: err.message || 'Failed to send OTP.' });
  }
});

// ---------------- Verify Registration Email OTP ----------------
router.post('/public/verify-otp', otpLimiter, async (req, res) => {
  try {
    const { email, otp } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanOtp = String(otp || '').trim();

    if (!cleanEmail || !isValidEmail(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    if (!cleanOtp || !/^\d{4}$/.test(cleanOtp)) {
      return res.status(400).json({ error: 'Invalid OTP. Please enter a 4-digit code.' });
    }

    const otpDoc = await Otp.findOne({
      identifier: cleanEmail,
      type: 'trainee-registration',
      used: false,
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 });

    if (!otpDoc) {
      console.warn(`[OTP Verification Failed] No active OTP found for ${maskEmail(cleanEmail)} (expired or used)`);
      return res.status(400).json({ error: 'Verification code has expired or is invalid. Please request a new code.' });
    }

    // Attempt limit check (max 5)
    if (otpDoc.attempts >= 5) {
      otpDoc.used = true;
      await otpDoc.save();
      console.warn(`[OTP Blocked] Max attempts exceeded for ${maskEmail(cleanEmail)}`);
      return res.status(400).json({ error: 'Too many failed attempts. Please request a new code.' });
    }

    // Support both hashed (bcrypt) and legacy plain text OTPs
    let isMatch = false;
    if (otpDoc.otp && (otpDoc.otp.startsWith('$2a') || otpDoc.otp.startsWith('$2b'))) {
      isMatch = await bcrypt.compare(cleanOtp, otpDoc.otp);
    } else {
      isMatch = (otpDoc.otp === cleanOtp);
    }

    if (!isMatch) {
      otpDoc.attempts += 1;
      if (otpDoc.attempts >= 5) {
        otpDoc.used = true;
      }
      await otpDoc.save();
      const remaining = Math.max(0, 5 - otpDoc.attempts);
      console.warn(`[OTP Failed] Incorrect code for ${maskEmail(cleanEmail)} (${remaining} attempts left)`);
      return res.status(400).json({
        error: remaining > 0
          ? `Incorrect OTP. You have ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
          : 'Too many failed attempts. Please request a new OTP.',
      });
    }

    // Successful verification: mark used to prevent reuse
    otpDoc.used = true;
    await otpDoc.save();

    // Issue cryptographic verification token valid for 15 minutes
    const verificationToken = jwt.sign(
      { email: cleanEmail, verified: true, purpose: 'trainee-registration' },
      getSecret(),
      { expiresIn: '15m' }
    );

    console.log(`[OTP Verification Success] Email verified for ${maskEmail(cleanEmail)}`);

    return res.json({
      ok: true,
      message: 'Email verified successfully.',
      verificationToken,
    });
  } catch (err) {
    console.error('[OTP Verification Error]', err.message);
    return res.status(500).json({ error: err.message || 'Verification failed.' });
  }
});

router.post('/public/register', registerLimiter, async (req, res) => {
  try {
    const config = await getConfig();
    if (!config.registrationOpen) {
      return res.status(403).json({ error: 'Registration is closed right now.' });
    }

    const d = req.body || {};

    // 1. Mandatory Name Validation
    const name = String(d.name || '').trim();
    if (!name) {
      return res.status(400).json({ error: 'This field is required.', field: 'name' });
    }

    // 2. Mandatory Email & OTP Verification Validation
    const email = String(d.email || '').trim().toLowerCase();
    if (!email) {
      return res.status(400).json({ error: 'This field is required.', field: 'email' });
    }
    if (!isValidGmail(email)) {
      return res.status(400).json({ error: 'Email must be a valid email ending with gmail.com.', field: 'email' });
    }

    const registrationOtpEnabled = config.emailVerificationControl?.registrationOtp !== false;
    const emailVerificationEnabled = config.emailVerificationControl?.emailVerification !== false;

    let emailVerified = false;
    let emailVerifiedAt = null;

    // Verification token check (strict cryptographic verification when OTP is ON)
    const verificationToken = String(d.verificationToken || '').trim();
    if (registrationOtpEnabled) {
      if (!verificationToken) {
        return res.status(400).json({ error: 'Please verify your email before registration.', field: 'email' });
      }

      try {
        const decoded = jwt.verify(verificationToken, getSecret());
        if (!decoded.verified || decoded.email !== email || decoded.purpose !== 'trainee-registration') {
          return res.status(400).json({ error: 'Please verify your email before registration.', field: 'email' });
        }
        emailVerified = true;
        emailVerifiedAt = new Date();
      } catch {
        return res.status(400).json({ error: 'Please verify your email before registration.', field: 'email' });
      }
    } else if (verificationToken) {
      // If OTP is OFF but user provided a valid verification token, respect verified status
      try {
        const decoded = jwt.verify(verificationToken, getSecret());
        if (decoded.verified && decoded.email === email && decoded.purpose === 'trainee-registration') {
          emailVerified = true;
          emailVerifiedAt = new Date();
        }
      } catch {}
    }

    // Check duplicate email
    const existingEmail = await Trainee.findOne({ email }).lean();
    if (existingEmail) {
      return res.status(409).json({ error: 'This email is already registered with another trainee.', field: 'email' });
    }

    // Optional password hashing if provided
    const password = String(d.password || '');
    const passwordHash = password ? await bcrypt.hash(password, 10) : '';

    // 4. Mandatory Mobile Number Validation
    const mobile = String(d.mobile || '').trim();
    if (!mobile) {
      return res.status(400).json({ error: 'This field is required.', field: 'mobile' });
    }
    if (!isValidMobile(mobile)) {
      return res.status(400).json({ error: ERROR_MESSAGES.MOBILE_INVALID, field: 'mobile' });
    }

    // 5. Mandatory Date of Birth
    const dob = String(d.dob || '').trim();
    if (!dob) {
      return res.status(400).json({ error: 'This field is required.', field: 'dob' });
    }

    // 6. Mandatory Gender
    const rawGender = String(d.gender || '').trim();
    if (!rawGender) {
      return res.status(400).json({ error: 'This field is required.', field: 'gender' });
    }
    const genderUpper = rawGender.toUpperCase();
    const gender = genderUpper === 'MALE' ? 'Male' : genderUpper === 'FEMALE' ? 'Female' : rawGender;

    // 6b. Food Preference (Veg / Non-Veg)
    const food = normalizeFoodPreference(d.food);
    if (!['VEG', 'NON-VEG'].includes(food)) {
      return res.status(400).json({ error: 'Food preference must be Veg or Non-Veg.', field: 'food' });
    }

    // 6c. State validation (if provided, must match official 28 States / 8 Union Territories)
    const rawState = String(d.state || '').trim();
    if (rawState && !isValidIndianState(rawState)) {
      return res.status(400).json({ error: 'Please select a valid Indian State or Union Territory.', field: 'state' });
    }
    const normalizedState = normalizeIndianState(rawState);

    // 7. Mandatory Guardian Contact
    const guardianContact = String(d.guardianContact || '').trim();
    if (!guardianContact) {
      return res.status(400).json({ error: 'This field is required.', field: 'guardianContact' });
    }
    if (!isValidGuardianContact(guardianContact)) {
      return res.status(400).json({ error: ERROR_MESSAGES.MOBILE_INVALID, field: 'guardianContact' });
    }

    // 8. Mandatory Guardian Name
    const guardianName = String(d.guardianName || '').trim();
    if (!guardianName) {
      return res.status(400).json({ error: 'This field is required.', field: 'guardianName' });
    }

    // 9. Mandatory Joining Date
    const rawJoiningDate = String(d.joiningDate || '').trim();
    const joiningDate = rawJoiningDate || todayStr();

    // 10. Aadhaar Number Validation, Verhoeff Checksum & Secure Masked + Encrypted Storage
    const rawAadhar = String(d.aadhar || '').replace(/\s+/g, '');
    let aadharMasked = '';
    let aadharEncrypted = '';
    let aadharHash = '';

    if (rawAadhar) {
      if (!isValidAadhaar(rawAadhar)) {
        return res.status(400).json({ error: 'Please enter a valid 12-digit Aadhaar number.', field: 'aadhar' });
      }

      aadharHash = hashAadhaar(rawAadhar);
      aadharEncrypted = encryptAadhaar(rawAadhar);
      aadharMasked = maskAadhaar(rawAadhar);

      // Check duplicate Aadhaar using hash and legacy raw value
      const existingAadhar = await Trainee.findOne({
        $or: [
          { aadharHash },
          { aadhar: rawAadhar },
        ],
      }).lean();

      if (existingAadhar) {
        return res.status(409).json({
          error: `This Aadhaar card number is already registered with another trainee (${existingAadhar.traineeId || existingAadhar.qrId}). Duplicate Aadhaar is not allowed.`,
        });
      }
    }

    // 11. Trainee ID (Optional; if supplied must not duplicate, case-insensitive)
    const rawTraineeId = String(d.traineeId || '').trim();
    let traineeId = '';
    if (rawTraineeId) {
      traineeId = rawTraineeId.toUpperCase();
      const exists = await Trainee.findOne({
        traineeId: { $regex: new RegExp(`^${escapeRegex(traineeId)}$`, 'i') },
      }).lean();
      if (exists) {
        return res.status(409).json({
          error: 'Trainee ID already exists. Please enter a different Trainee ID.',
          field: 'traineeId',
        });
      }
    }

    // Clean & prepare remaining fields
    const clean = {};
    for (const k of [
      'qualification', 'food', 'photo', 'address1', 'state',
    ]) {
      clean[k] = typeof d[k] === 'string' ? d[k].trim().slice(0, k === 'photo' ? 400000 : 200) : '';
    }

    clean.name = name;
    clean.email = email;
    clean.mobile = mobile;
    clean.dob = dob;
    clean.gender = gender;
    clean.food = food;
    clean.state = normalizedState;
    clean.guardianName = guardianName;
    clean.guardianContact = guardianContact;
    clean.joiningDate = joiningDate;
    clean.passwordHash = passwordHash;

    // Secure Aadhaar handling: Plain text is NEVER stored in database
    clean.aadhar = aadharMasked;
    clean.aadharMasked = aadharMasked;
    clean.aadharEncrypted = aadharEncrypted;
    clean.aadharHash = aadharHash;

    const trainees = await Trainee.find({}, 'hostelId qrId').lean();
    const hostelId = nextId('HST', trainees.map((t) => t.hostelId), 4);

    let qrId = nextId('QR', trainees.map((t) => t.qrId), 5);
    let counter = 1;
    while (await Trainee.exists({ qrId })) {
      qrId = `QR-${String(trainees.length + counter).padStart(5, '0')}`;
      counter++;
    }

    const freeStayExpiryDate = addThreeCalendarMonths(joiningDate);

    // Google Drive photo handling
    let photoDriveId = '';
    let photoDriveUrl = '';
    let photoDriveMimeType = 'image/jpeg';
    let photoDriveSize = 0;
    let finalPhoto = clean.photo || '';

    const photoIdentifier = traineeId || qrId;
    if (clean.photo) {
      try {
        const uploadResult = await uploadTraineePhoto({
          traineeId: photoIdentifier,
          photoInput: clean.photo,
        });
        if (uploadResult?.uploadedToDrive && uploadResult.fileId) {
          photoDriveId = uploadResult.fileId;
          photoDriveUrl = uploadResult.driveUrl;
          photoDriveMimeType = uploadResult.mimeType;
          photoDriveSize = uploadResult.size;
          finalPhoto = `/api/public/photo/${encodeURIComponent(photoIdentifier)}`;
        }
      } catch (uploadErr) {
        console.warn(`[Google Drive Photo Warning] ${photoIdentifier}: ${uploadErr.message}`);
      }
    }

    const finalTraineeId = traineeId || qrId;

    const newTrainee = await Trainee.create({
      ...clean,
      photo: finalPhoto,
      photoDriveId,
      photoDriveUrl,
      photoDriveMimeType,
      photoDriveSize,
      photoDriveUpdatedAt: photoDriveId ? new Date() : undefined,
      traineeId: finalTraineeId,
      hostelId,
      qrId,
      qrStatus: 'ACTIVE',
      custom: d.custom && typeof d.custom === 'object' ? d.custom : {},
      employmentStatus: 'ACTIVE',
      hostelStatus: (config?.approvalConfig?.enabled === false) ? 'ACTIVE' : 'PENDING REVIEW',
      approvalStatus: (config?.approvalConfig?.enabled === false) ? 'APPROVED' : 'PENDING_APPROVAL',
      hostel: '',
      roomNo: '',
      remarks: '',
      submissionDate: todayStr(),
      approvedBy: (config?.approvalConfig?.enabled === false) ? 'SYSTEM_AUTO_APPROVED' : '',
      joiningDate,
      freeStayExpiryDate,
      paymentStatus: 'FREE',
      emailVerified,
      emailVerifiedAt,
      aadhaarVerificationStatus: rawAadhar ? 'FORMAT_VALIDATED' : 'UNVERIFIED',
    });

    // 1. Dispatch Email 2: Trainee Registration Confirmation (if enabled)
    if (config?.emailVerificationControl?.registrationCompleteEmail !== false) {
      sendRegistrationConfirmationEmail({ trainee: newTrainee }).catch((err) =>
        console.warn('[Registration Confirmation Dispatch Error]', err.message)
      );
    } else {
      console.log(`[REGISTRATION CONFIRMATION EMAIL DISABLED] Skipped for ${finalTraineeId} by Super Admin configuration.`);
    }

    // 2. Dispatch Email 3: Admin AND Warden Approval Request Notification (Only if approval workflow AND approval emails are enabled)
    if (config?.approvalConfig?.enabled !== false) {
      if (config?.emailVerificationControl?.approvalEmail !== false) {
        sendApprovalRequestNotification({ trainee: newTrainee }).catch((err) =>
          console.warn('[Admin/Warden Approval Notification Dispatch Error]', err.message)
        );
      } else {
        console.log(`[APPROVAL EMAIL DISABLED] Skipped approval notification email for ${finalTraineeId} by Super Admin configuration.`);
      }
    } else {
      console.log(`[APPROVAL WORKFLOW DISABLED] Auto-approved trainee ${finalTraineeId} without sending approval request emails.`);
    }

    await bumpRev();
    return res.json({ ok: true, hostelId, traineeId: finalTraineeId, qrId });
  } catch (err) {
    if (err.code === 11000) {
      if (err.keyPattern?.traineeId) {
        return res.status(409).json({
          error: 'Trainee ID already exists. Please enter a different Trainee ID.',
          field: 'traineeId',
        });
      }
      if (err.keyPattern?.aadharHash || err.keyPattern?.aadhar) {
        return res.status(409).json({
          error: 'This Aadhar card number is already registered with another trainee.',
          field: 'aadhar',
        });
      }
      return res.status(409).json({
        error: 'Trainee ID already exists. Please enter a different Trainee ID.',
        field: 'traineeId',
      });
    }
    return res.status(500).json({ error: err.message });
  }
});

// ================================================================================
// PUBLIC QR SELF-SERVICE WORKFLOWS (Outing, Leave, Permanent Vacate, Complaint, Attendance)
// Trainee ID lookup + Name confirmation (NO OTP / NO Password) with signed tokens
// ================================================================================
const VALID_QR_FORM_TYPES = ['leave', 'outing', 'permanent-vacate', 'complaint', 'attendance'];

function cleanPhoneNumber(raw) {
  const digits = String(raw || '').replace(/[^\d+]/g, '').trim();
  const bareDigits = digits.replace(/\D/g, '');
  if (bareDigits.length < 10 || bareDigits.length > 15) return '';
  return digits;
}
const INELIGIBLE_ATTENDANCE_STATUSES = [
  'PENDING REVIEW',
  'PENDING_APPROVAL',
  'REJECTED',
  'RESIGNED',
  'PERMANENT VACATE',
  'INACTIVE',
];
const VALID_ATTENDANCE_SHIFTS = ['A', 'B', 'C', 'G', '12HRS', 'WO', 'L'];

function buildQrIdFilter(trainee) {
  const clauses = [];
  if (trainee.traineeId) clauses.push({ traineeId: trainee.traineeId });
  if (trainee.qrId) clauses.push({ qrId: trainee.qrId });
  return clauses.length > 0 ? { $or: clauses } : { _id: null };
}

async function verifyQrConfirmToken(confirmToken, expectedFormType) {
  const raw = String(confirmToken || '').trim();
  if (!raw) {
    const err = new Error('Trainee verification session is required. Please enter and confirm your Trainee ID first.');
    err.status = 401;
    throw err;
  }

  let decoded;
  try {
    decoded = jwt.verify(raw, getSecret());
  } catch {
    const err = new Error('Your confirmation session has expired. Please enter and confirm your Trainee ID again.');
    err.status = 401;
    throw err;
  }

  if (
    decoded.purpose !== 'qr-self-service-confirmed' ||
    decoded.confirmed !== true ||
    decoded.formType !== expectedFormType ||
    !decoded.sub
  ) {
    const err = new Error('Invalid Trainee confirmation token for this form.');
    err.status = 403;
    throw err;
  }

  const trainee = await Trainee.findById(decoded.sub);
  if (!trainee || trainee.hostelStatus === 'REJECTED' || trainee.approvalStatus === 'REJECTED') {
    const err = new Error('Trainee record could not be verified.');
    err.status = 404;
    throw err;
  }

  if (
    expectedFormType === 'attendance' &&
    (INELIGIBLE_ATTENDANCE_STATUSES.includes(trainee.hostelStatus) || trainee.employmentStatus === 'RESIGNED')
  ) {
    const err = new Error(
      `Attendance Denied: ${trainee.name} is currently marked as ${trainee.hostelStatus || trainee.employmentStatus} and cannot mark attendance.`
    );
    err.status = 403;
    throw err;
  }

  return trainee;
}

// 1. Lookup Trainee ID (returns ONLY Trainee Name + signed lookupToken)
router.post('/public/qr/lookup', qrLookupLimiter, async (req, res) => {
  try {
    const rawId = String(req.body?.traineeId || '').trim();
    const formType = String(req.body?.formType || '').trim().toLowerCase();

    if (!VALID_QR_FORM_TYPES.includes(formType)) {
      return res.status(400).json({ error: 'Invalid form type.' });
    }
    if (!rawId) {
      return res.status(400).json({ error: 'Please enter your Trainee ID.' });
    }

    const rx = new RegExp(`^${escapeRegex(rawId)}$`, 'i');
    const trainee = await Trainee.findOne({
      $or: [
        { traineeId: rawId.toUpperCase() },
        { traineeId: rx },
        { qrId: rawId.toUpperCase() },
        { qrId: rx },
      ],
    }).lean();

    if (!trainee || trainee.hostelStatus === 'REJECTED' || trainee.approvalStatus === 'REJECTED') {
      return res.status(404).json({ error: 'Invalid Trainee ID. Please check and try again.' });
    }

    if (
      formType === 'attendance' &&
      (INELIGIBLE_ATTENDANCE_STATUSES.includes(trainee.hostelStatus) || trainee.employmentStatus === 'RESIGNED')
    ) {
      return res.status(403).json({
        error: `Attendance Denied: ${trainee.name} (${trainee.traineeId}) is currently marked as ${trainee.hostelStatus || trainee.employmentStatus}.`,
      });
    }

    const lookupToken = jwt.sign(
      {
        purpose: 'qr-self-service-lookup',
        sub: String(trainee._id),
        traineeId: trainee.traineeId,
        formType,
      },
      getSecret(),
      { expiresIn: '15m' }
    );

    return res.json({
      ok: true,
      traineeName: trainee.name,
      lookupToken,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// 2. Confirm Trainee Name -> issues short-lived signed confirmToken bound to MongoDB trainee._id
router.post('/public/qr/confirm', qrLookupLimiter, async (req, res) => {
  try {
    const lookupToken = String(req.body?.lookupToken || '').trim();
    const formType = String(req.body?.formType || '').trim().toLowerCase();

    if (!VALID_QR_FORM_TYPES.includes(formType)) {
      return res.status(400).json({ error: 'Invalid form type.' });
    }
    if (!lookupToken) {
      return res.status(400).json({ error: 'Lookup token is required. Please enter your Trainee ID again.' });
    }

    let decoded;
    try {
      decoded = jwt.verify(lookupToken, getSecret());
    } catch {
      return res.status(401).json({ error: 'Lookup session expired. Please enter your Trainee ID again.' });
    }

    if (decoded.purpose !== 'qr-self-service-lookup' || decoded.formType !== formType || !decoded.sub) {
      return res.status(403).json({ error: 'Invalid lookup token.' });
    }

    const trainee = await Trainee.findById(decoded.sub).lean();
    if (!trainee || trainee.hostelStatus === 'REJECTED' || trainee.approvalStatus === 'REJECTED') {
      return res.status(404).json({ error: 'Invalid Trainee ID. Please check and try again.' });
    }

    if (
      formType === 'attendance' &&
      (INELIGIBLE_ATTENDANCE_STATUSES.includes(trainee.hostelStatus) || trainee.employmentStatus === 'RESIGNED')
    ) {
      return res.status(403).json({
        error: `Attendance Denied: ${trainee.name} is currently marked as ${trainee.hostelStatus || trainee.employmentStatus}.`,
      });
    }

    if (
      ['leave', 'outing'].includes(formType) &&
      (trainee.hostelStatus === 'PERMANENT VACATE' || trainee.employmentStatus === 'RESIGNED')
    ) {
      return res.status(403).json({
        error: `Cannot access ${formType === 'leave' ? 'Leave' : 'Outing'} form: Your status is currently ${trainee.hostelStatus || trainee.employmentStatus}.`,
      });
    }

    const confirmToken = jwt.sign(
      {
        purpose: 'qr-self-service-confirmed',
        confirmed: true,
        sub: String(trainee._id),
        traineeId: trainee.traineeId || trainee.qrId || '',
        formType,
      },
      getSecret(),
      { expiresIn: '20m' }
    );

    let activeLeave = null;
    let activeOuting = null;
    let activePermanentVacate = null;
    let todayAttendance = null;
    let modeAction = 'OUT';
    const serverDate = todayStr();
    const serverTime = currentTimeStr();
    const serverTimestamp = new Date().toISOString();

    if (formType === 'leave') {
      const candidates = await OutingVacate.find({
        $and: [buildQrIdFilter(trainee), { type: { $in: ['LEAVE', 'TEMPORARY VACATE'] } }],
      })
        .sort({ createdAt: -1 })
        .lean();
      const open = candidates.find((c) => isActiveOutTransaction(c));
      if (open) {
        modeAction = 'IN';
        activeLeave = {
          id: open.id,
          movementType: 'LEAVE',
          status: 'OUT',
          leaveType: open.leaveType || 'Casual Leave',
          outDate: open.outDate || open.fromDate || '',
          outTime: open.outTime || '',
          outDateTime: open.outDateTime || open.departedAt || null,
          expectedReturnDate: open.expectedReturnDate || open.expectedReturn || '',
          expectedReturnTime: open.expectedReturnTime || '',
          destination: open.destination || '',
          reason: open.reason || open.purpose || '',
        };
      }
    } else if (formType === 'outing') {
      const candidates = await OutingVacate.find({
        $and: [buildQrIdFilter(trainee), { type: 'OUTING' }],
      })
        .sort({ createdAt: -1 })
        .lean();
      const open = candidates.find((c) => isActiveOutTransaction(c));
      if (open) {
        modeAction = 'IN';
        activeOuting = {
          id: open.id,
          movementType: 'OUTING',
          status: 'OUT',
          outDate: open.outDate || open.fromDate || open.date || '',
          outTime: open.outTime || '',
          outDateTime: open.outDateTime || open.departedAt || null,
          expectedReturnDate: open.expectedReturnDate || open.expectedReturn || '',
          expectedReturnTime: open.expectedReturnTime || '',
          destination: open.destination || '',
          reason: open.reason || open.purpose || '',
          purpose: open.purpose || open.reason || '',
        };
      }
    } else if (formType === 'permanent-vacate') {
      const existingPv = await OutingVacate.findOne({
        $and: [
          buildQrIdFilter(trainee),
          { type: 'PERMANENT VACATE' },
          { status: { $in: ['PENDING', 'APPROVED', 'COMPLETED'] } },
        ],
      })
        .sort({ createdAt: -1 })
        .lean();
      if (existingPv) {
        activePermanentVacate = {
          id: existingPv.id,
          status: getEffectiveApplicationStatus(existingPv),
          requestedVacateDate: existingPv.requestedVacateDate || existingPv.outDate || existingPv.fromDate || '',
          actualVacateDate: existingPv.actualVacateDate || '',
          reason: existingPv.reason || '',
        };
      }
    } else if (formType === 'attendance') {
      const existingToday = await Attendance.findOne({
        $and: [buildQrIdFilter(trainee), { date: serverDate }],
      })
        .sort({ scannedAt: -1, createdAt: -1 })
        .lean();
      if (existingToday) {
        todayAttendance = {
          date: existingToday.date,
          shift: existingToday.shift,
          status: existingToday.attendanceStatus || getAttendanceStatusFromShift(existingToday.shift),
          scannedAt: existingToday.scannedAt,
        };
      }
    }

    return res.json({
      ok: true,
      confirmToken,
      modeAction,
      trainee: {
        traineeId: trainee.traineeId || trainee.qrId || '',
        traineeName: trainee.name,
        mobile: trainee.mobile || '',
        roomNo: trainee.roomNo || '',
        hostel: trainee.hostel || '',
        department: trainee.custom?.department || trainee.qualification || trainee.designation || '',
        hostelStatus: trainee.hostelStatus || '',
      },
      activeLeave,
      activeOuting,
      activePermanentVacate,
      todayAttendance,
      serverDate,
      serverTime,
      serverTimestamp,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

async function restoreTraineeHostelStatusAfterQrIn(trainee, closedRecordId) {
  if (['PERMANENT VACATE', 'RESIGNED', 'REJECTED', 'INACTIVE'].includes(trainee.hostelStatus)) {
    return trainee.hostelStatus;
  }
  const otherDocs = await OutingVacate.find({
    id: { $ne: closedRecordId },
    $and: [buildQrIdFilter(trainee), { type: { $in: ['OUTING', 'LEAVE', 'TEMPORARY VACATE'] } }],
  }).lean();
  const stillOut = otherDocs.find((d) => isActiveOutTransaction(d));
  const nextStatus = stillOut ? (stillOut.type === 'OUTING' ? 'OUTING' : 'ON LEAVE') : 'ACTIVE';
  if (trainee.hostelStatus !== nextStatus) {
    trainee.hostelStatus = nextStatus;
    await trainee.save();
  }
  return nextStatus;
}

function computeQrDuration(open, actualInNow, inDate, inTime) {
  const startDt = open.outDateTime
    ? new Date(open.outDateTime)
    : open.departedAt
    ? new Date(open.departedAt)
    : parseIstDateTime(open.outDate || open.fromDate || open.date, open.outTime || '00:00');
  if (startDt && !Number.isNaN(startDt.getTime()) && actualInNow >= startDt) {
    return formatDurationMs(actualInNow.getTime() - startDt.getTime());
  }
  const depDate = open.outDate || open.fromDate || open.date || inDate;
  const depTime = open.outTime || '00:00';
  return calculateDuration(depDate, depTime, inDate, inTime);
}

async function handlePublicQrIn({ req, res, formType, types, label }) {
  try {
    const body = req.body || {};
    const trainee = await verifyQrConfirmToken(body.confirmToken, formType);
    const remarks = String(body.remarks || '').trim();

    const candidates = await OutingVacate.find({
      $and: [buildQrIdFilter(trainee), { type: { $in: types } }],
    })
      .sort({ createdAt: -1 })
      .lean();
    const open = candidates.find((c) => isActiveOutTransaction(c));
    if (!open) {
      return res.status(409).json({
        error: `No active ${label} OUT transaction found. You are already marked as IN.`,
      });
    }

    const actualInNow = new Date();
    const inDate = todayStr();
    const inTime = currentTimeStr();
    const duration = computeQrDuration(open, actualInNow, inDate, inTime);

    const updateSet = {
      inDate,
      inTime,
      inDateTime: actualInNow,
      duration,
      isCompleted: true,
      expectedReturn: inDate,
      status: 'IN',
      workflowStep: 'IN',
      returnedBy: `${trainee.name} (QR Self-Service)`,
      returnedAt: actualInNow,
      closedBy: `${trainee.name} (QR Self-Service)`,
    };
    if (remarks) {
      updateSet.returnRemarks = remarks;
      updateSet.remarks = open.remarks ? `${open.remarks}; Return: ${remarks}` : remarks;
    }

    const updated = await OutingVacate.findOneAndUpdate(
      { _id: open._id, isCompleted: false },
      {
        $set: updateSet,
        $unset: { activeOutLockKey: 1 },
        $push: {
          statusHistory: {
            status: 'IN',
            action: 'QR_IN_CONFIRMED',
            remarks: remarks || `Returned via QR at ${inDate} ${inTime} (${duration})`,
            updatedBy: trainee.name,
            updatedAt: actualInNow,
          },
        },
      },
      { new: true }
    ).lean();

    if (!updated) {
      return res.status(409).json({
        error: `Duplicate IN blocked: ${label} transaction ${open.id} has already been marked IN.`,
      });
    }

    const nextTraineeStatus = await restoreTraineeHostelStatusAfterQrIn(trainee, updated.id);
    await bumpRev();

    return res.json({
      ok: true,
      action: 'IN',
      applicationId: updated.id,
      message: `${label} return confirmed! Status updated to IN (Inside Hostel).`,
      record: {
        id: updated.id,
        movementType: updated.movementType || (formType === 'leave' ? 'LEAVE' : 'OUTING'),
        traineeId: updated.traineeId,
        traineeName: updated.traineeName,
        roomNo: updated.roomNo || trainee.roomNo || '',
        outDate: updated.outDate || updated.fromDate || '',
        outTime: updated.outTime || '',
        inDate: updated.inDate,
        inTime: updated.inTime,
        inDateTime: updated.inDateTime,
        destination: updated.destination,
        reason: updated.reason || updated.purpose,
        duration: updated.duration,
        status: 'IN',
        traineeStatus: nextTraineeStatus,
      },
    });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
}

// 3. Public Leave OUT Submission (No Approval Required -> immediately OUT)
router.post('/public/qr/leave', qrSubmitLimiter, async (req, res) => {
  try {
    const body = req.body || {};
    const trainee = await verifyQrConfirmToken(body.confirmToken, 'leave');

    if (trainee.hostelStatus === 'PERMANENT VACATE' || trainee.employmentStatus === 'RESIGNED') {
      return res.status(403).json({
        error: `Cannot submit Leave OUT: Your status is currently ${trainee.hostelStatus || trainee.employmentStatus}.`,
      });
    }

    const existingCandidates = await OutingVacate.find({
      $and: [buildQrIdFilter(trainee), { type: { $in: ['LEAVE', 'TEMPORARY VACATE'] } }],
    }).lean();
    const blocking = existingCandidates.find((c) => isActiveOutTransaction(c));
    if (blocking) {
      return res.status(409).json({
        error: `Duplicate OUT blocked: You already have an active Leave OUT transaction (${blocking.id}). Please scan again to mark IN.`,
        existingApplicationId: blocking.id,
      });
    }

    const serverDate = todayStr();
    const serverTime = currentTimeStr();
    const leaveType = String(body.leaveType || 'Casual Leave').trim() || 'Casual Leave';
    const outDate = String(body.leaveStartDate || body.outDate || serverDate).trim();
    const expectedReturnDate = String(body.expectedReturnDate || '').trim();
    const outTime = String(body.outTime || body.departureTime || serverTime).trim();
    const reason = String(body.reason || '').trim();
    const destination = String(body.destination || body.address || '').trim();
    const contactNumber = cleanPhoneNumber(body.contactNumber) || cleanPhoneNumber(trainee.mobile) || '';
    const remarks = String(body.remarks || '').trim();

    if (!outDate) return res.status(400).json({ error: 'Leave Start Date is required.' });
    if (!expectedReturnDate) return res.status(400).json({ error: 'Expected Return Date is required.' });
    if (!outTime) return res.status(400).json({ error: 'Out Time is required.' });
    if (expectedReturnDate < outDate) {
      return res.status(400).json({ error: 'Expected Return Date cannot be before Leave Start Date.' });
    }
    if (!reason || reason.length < 2) return res.status(400).json({ error: 'Reason for Leave is required.' });
    if (!destination) return res.status(400).json({ error: 'Going To / Address is required.' });

    const actualNow = new Date();
    const outDateTime =
      outDate === serverDate ? actualNow : parseIstDateTime(outDate, outTime) || actualNow;
    const expectedReturnDateTime = parseIstDateTime(expectedReturnDate, String(body.expectedReturnTime || '23:59').trim());
    const department = trainee.custom?.department || trainee.qualification || trainee.designation || '';
    const id = await getNextRecordId(OutingVacate, 'LV');

    const record = await OutingVacate.create({
      id,
      traineeId: trainee.traineeId || trainee.qrId || '',
      qrId: trainee.qrId || '',
      traineeName: trainee.name,
      mobile: trainee.mobile || contactNumber || '',
      hostel: trainee.hostel || '',
      roomNo: trainee.roomNo || '',
      department,
      type: 'LEAVE',
      movementType: 'LEAVE',
      leaveType,
      purpose: reason,
      reason,
      destination,
      contactNumber,
      applicationDate: serverDate,
      outDate,
      outTime,
      outDateTime,
      expectedReturnDate,
      expectedReturn: expectedReturnDate,
      expectedReturnTime: String(body.expectedReturnTime || '').trim(),
      expectedReturnDateTime,
      inDate: '',
      inTime: '',
      inDateTime: null,
      duration: '',
      isCompleted: false,
      date: serverDate,
      fromDate: outDate,
      status: 'OUT',
      workflowStep: 'OUT',
      activeOutLockKey: `${trainee._id}:LEAVE`,
      departedBy: `${trainee.name} (QR Self-Service)`,
      departedAt: actualNow,
      remarks,
      statusHistory: [
        {
          status: 'OUT',
          action: 'QR_OUT_RECORDED',
          remarks: `Leave OUT recorded via QR (${leaveType} · ${destination})`,
          updatedBy: trainee.name,
          updatedAt: actualNow,
        },
      ],
      submissionSource: 'QR_SELF_SERVICE',
      recordedBy: `${trainee.name} (QR Self-Service)`,
    });

    trainee.hostelStatus = 'ON LEAVE';
    await trainee.save();
    await bumpRev();

    return res.status(201).json({
      ok: true,
      action: 'OUT',
      applicationId: record.id,
      message: `Leave OUT recorded successfully (${record.id}). Your movement status is now OUT.`,
      record: {
        id: record.id,
        movementType: 'LEAVE',
        leaveType: record.leaveType,
        traineeId: record.traineeId,
        traineeName: record.traineeName,
        mobile: record.mobile,
        roomNo: record.roomNo,
        department: record.department,
        outDate: record.outDate,
        outTime: record.outTime,
        outDateTime: record.outDateTime,
        expectedReturnDate: record.expectedReturnDate,
        destination: record.destination,
        reason: record.reason,
        status: 'OUT',
      },
    });
  } catch (err) {
    if (err.code === 11000 && err.keyPattern?.activeOutLockKey) {
      return res.status(409).json({
        error: 'Duplicate OUT blocked: You already have an active Leave OUT transaction.',
      });
    }
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// 3B. Public Leave IN Confirmation (Second Scan)
router.post('/public/qr/leave/in', qrSubmitLimiter, (req, res) =>
  handlePublicQrIn({
    req,
    res,
    formType: 'leave',
    types: ['LEAVE', 'TEMPORARY VACATE'],
    label: 'Leave',
  })
);

// 4. Public Outing OUT Submission (No Approval Required -> immediately OUT)
router.post('/public/qr/outing', qrSubmitLimiter, async (req, res) => {
  try {
    const body = req.body || {};
    const trainee = await verifyQrConfirmToken(body.confirmToken, 'outing');

    if (trainee.hostelStatus === 'PERMANENT VACATE' || trainee.employmentStatus === 'RESIGNED') {
      return res.status(403).json({
        error: `Cannot submit Outing OUT: Your status is currently ${trainee.hostelStatus || trainee.employmentStatus}.`,
      });
    }

    const existingCandidates = await OutingVacate.find({
      $and: [buildQrIdFilter(trainee), { type: 'OUTING' }],
    }).lean();
    const blocking = existingCandidates.find((c) => isActiveOutTransaction(c));
    if (blocking) {
      return res.status(409).json({
        error: `Duplicate OUT blocked: You already have an active Outing OUT transaction (${blocking.id}). Please scan again to mark IN.`,
        existingApplicationId: blocking.id,
      });
    }

    const serverDate = todayStr();
    const serverTime = currentTimeStr();
    const outDate = String(body.outingDate || body.outDate || serverDate).trim();
    const outTime = String(body.outTime || body.departureTime || serverTime).trim();
    const expectedReturnDate = String(body.expectedReturnDate || outDate).trim();
    const expectedReturnTime = String(body.expectedReturnTime || '').trim();
    const destination = String(body.destination || '').trim();
    const purpose = String(body.purpose || body.reason || '').trim();
    const contactNumber = cleanPhoneNumber(body.contactNumber) || cleanPhoneNumber(trainee.mobile) || '';
    const remarks = String(body.remarks || '').trim();

    if (!outDate || !outTime) {
      return res.status(400).json({ error: 'Out Date and Out Time are required.' });
    }
    if (!expectedReturnDate) {
      return res.status(400).json({ error: 'Expected Return Date is required.' });
    }
    if (expectedReturnDate < outDate) {
      return res.status(400).json({ error: 'Expected Return Date cannot be before Out Date.' });
    }
    if (expectedReturnDate === outDate && expectedReturnTime && expectedReturnTime < outTime) {
      return res.status(400).json({ error: 'Expected Return Time cannot be before Out Time.' });
    }
    if (!destination) return res.status(400).json({ error: 'Destination / Going To is required.' });
    if (!purpose || purpose.length < 2) return res.status(400).json({ error: 'Reason for Outing is required.' });

    const actualNow = new Date();
    const outDateTime =
      outDate === serverDate ? actualNow : parseIstDateTime(outDate, outTime) || actualNow;
    const expectedReturnDateTime = parseIstDateTime(expectedReturnDate, expectedReturnTime || '23:59');
    const department = trainee.custom?.department || trainee.qualification || trainee.designation || '';
    const id = await getNextRecordId(OutingVacate, 'OUT');

    const record = await OutingVacate.create({
      id,
      traineeId: trainee.traineeId || trainee.qrId || '',
      qrId: trainee.qrId || '',
      traineeName: trainee.name,
      mobile: trainee.mobile || contactNumber || '',
      hostel: trainee.hostel || '',
      roomNo: trainee.roomNo || '',
      department,
      type: 'OUTING',
      movementType: 'OUTING',
      purpose,
      reason: purpose,
      destination,
      contactNumber,
      applicationDate: serverDate,
      outDate,
      outTime,
      outDateTime,
      expectedReturnDate,
      expectedReturn: expectedReturnDate,
      expectedReturnTime,
      expectedReturnDateTime,
      inDate: '',
      inTime: '',
      inDateTime: null,
      duration: '',
      isCompleted: false,
      date: serverDate,
      fromDate: outDate,
      status: 'OUT',
      workflowStep: 'OUT',
      activeOutLockKey: `${trainee._id}:OUTING`,
      departedBy: `${trainee.name} (QR Self-Service)`,
      departedAt: actualNow,
      remarks,
      statusHistory: [
        {
          status: 'OUT',
          action: 'QR_OUT_RECORDED',
          remarks: `Outing OUT recorded via QR (${destination})`,
          updatedBy: trainee.name,
          updatedAt: actualNow,
        },
      ],
      submissionSource: 'QR_SELF_SERVICE',
      recordedBy: `${trainee.name} (QR Self-Service)`,
    });

    trainee.hostelStatus = 'OUTING';
    await trainee.save();
    await bumpRev();

    return res.status(201).json({
      ok: true,
      action: 'OUT',
      applicationId: record.id,
      message: `Outing OUT recorded successfully (${record.id}). Your movement status is now OUT.`,
      record: {
        id: record.id,
        movementType: 'OUTING',
        traineeId: record.traineeId,
        traineeName: record.traineeName,
        mobile: record.mobile,
        roomNo: record.roomNo,
        department: record.department,
        outDate: record.outDate,
        outTime: record.outTime,
        outDateTime: record.outDateTime,
        expectedReturnDate: record.expectedReturnDate,
        expectedReturnTime: record.expectedReturnTime,
        destination: record.destination,
        reason: record.reason,
        status: 'OUT',
      },
    });
  } catch (err) {
    if (err.code === 11000 && err.keyPattern?.activeOutLockKey) {
      return res.status(409).json({
        error: 'Duplicate OUT blocked: You already have an active Outing OUT transaction.',
      });
    }
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// 4A. Public Outing IN Confirmation (Second Scan)
router.post('/public/qr/outing/in', qrSubmitLimiter, (req, res) =>
  handlePublicQrIn({
    req,
    res,
    formType: 'outing',
    types: ['OUTING'],
    label: 'Outing',
  })
);

// 4B. Public Permanent Vacate Application Submission
router.post('/public/qr/permanent-vacate', qrSubmitLimiter, async (req, res) => {
  try {
    const body = req.body || {};
    const trainee = await verifyQrConfirmToken(body.confirmToken, 'permanent-vacate');

    if (trainee.hostelStatus === 'PERMANENT VACATE') {
      return res.status(409).json({
        error: 'You have already completed Permanent Vacate.',
      });
    }

    const existingPv = await OutingVacate.findOne({
      $and: [
        buildQrIdFilter(trainee),
        { type: 'PERMANENT VACATE' },
        { status: { $in: ['PENDING', 'APPROVED', 'COMPLETED'] } },
      ],
    }).lean();
    if (existingPv) {
      return res.status(409).json({
        error: `Duplicate submission blocked: You already have a Permanent Vacate application (${existingPv.id} · Status: ${getEffectiveApplicationStatus(existingPv)}).`,
        existingApplicationId: existingPv.id,
      });
    }

    const requestedVacateDate = String(body.requestedVacateDate || body.vacateDate || '').trim();
    const reason = String(body.reason || '').trim();
    const forwardingAddress = String(body.forwardingAddress || body.destination || '').trim();
    const contactNumber = cleanPhoneNumber(body.contactNumber);
    const remarks = String(body.remarks || '').trim();

    if (!requestedVacateDate) return res.status(400).json({ error: 'Requested Permanent Vacate Date is required.' });
    if (!reason || reason.length < 3) return res.status(400).json({ error: 'Reason for Permanent Vacate is required.' });
    if (!forwardingAddress) return res.status(400).json({ error: 'Forwarding Address is required.' });
    if (!contactNumber) {
      return res.status(400).json({ error: 'Please enter a valid Contact Number (10–15 digits).' });
    }

    const appDate = todayStr();
    const id = await getNextRecordId(OutingVacate, 'PV');
    const record = await OutingVacate.create({
      id,
      traineeId: trainee.traineeId || '',
      qrId: trainee.qrId || '',
      traineeName: trainee.name,
      hostel: trainee.hostel || '',
      roomNo: trainee.roomNo || '',
      type: 'PERMANENT VACATE',
      purpose: reason,
      reason,
      forwardingAddress,
      destination: forwardingAddress,
      contactNumber,
      applicationDate: appDate,
      requestedVacateDate,
      actualVacateDate: '',
      outDate: requestedVacateDate,
      fromDate: requestedVacateDate,
      expectedReturn: '',
      date: appDate,
      isCompleted: false,
      status: 'PENDING',
      workflowStep: 'PENDING',
      remarks,
      statusHistory: [
        {
          status: 'PENDING',
          action: 'SUBMITTED',
          remarks: 'Permanent Vacate application submitted via QR',
          updatedBy: trainee.name,
          updatedAt: new Date(),
        },
      ],
      submissionSource: 'QR_SELF_SERVICE',
      recordedBy: `${trainee.name} (QR Application)`,
    });

    await bumpRev();

    return res.status(201).json({
      ok: true,
      applicationId: record.id,
      message: `Permanent Vacate application ${record.id} submitted successfully and is pending admin review.`,
      record: {
        id: record.id,
        traineeId: record.traineeId,
        traineeName: record.traineeName,
        applicationDate: record.applicationDate,
        requestedVacateDate: record.requestedVacateDate,
        forwardingAddress: record.forwardingAddress,
        status: record.status,
      },
    });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// 5. Public Complaint Submission
router.post('/public/qr/complaint', qrSubmitLimiter, async (req, res) => {
  try {
    const body = req.body || {};
    const trainee = await verifyQrConfirmToken(body.confirmToken, 'complaint');

    const category = String(body.category || '').trim();
    const description = String(body.description || '').trim();
    const date = String(body.date || todayStr()).trim();
    const attachment = String(body.attachment || '').trim();
    const attachmentName = String(body.attachmentName || '').trim().slice(0, 180);

    if (!category) {
      return res.status(400).json({ error: 'Complaint Category is required.' });
    }
    if (!description || description.length < 5) {
      return res.status(400).json({ error: 'Complaint Description is required (at least 5 characters).' });
    }
    if (attachment && attachment.length > 2000000) {
      return res.status(400).json({ error: 'Attachment file is too large (max ~1.5 MB).' });
    }
    if (attachment && !attachment.startsWith('data:') && !/^https?:\/\//i.test(attachment)) {
      return res.status(400).json({ error: 'Invalid attachment format.' });
    }

    const complaintId = await getNextRecordId(Remark, 'CMP');
    const record = await Remark.create({
      id: complaintId,
      complaintId,
      traineeId: trainee.traineeId || trainee.qrId,
      qrId: trainee.qrId || '',
      traineeName: trainee.name,
      hostel: trainee.hostel || '',
      roomNo: trainee.roomNo || '',
      date,
      type: 'COMPLAINT',
      category,
      text: description,
      description,
      attachment,
      attachmentName,
      actionTaken: '',
      resolutionRemarks: '',
      status: 'OPEN',
      reportedBy: trainee.name,
      submissionSource: 'QR_SELF_SERVICE',
      history: [
        {
          status: 'OPEN',
          remarks: `Submitted via QR Self-Service (${category})`,
          updatedBy: trainee.name,
          updatedAt: new Date(),
        },
      ],
    });

    await bumpRev();

    return res.status(201).json({
      ok: true,
      complaintId: record.complaintId,
      message: `Complaint ${record.complaintId} submitted successfully.`,
      record: {
        id: record.id,
        complaintId: record.complaintId,
        traineeId: record.traineeId,
        traineeName: record.traineeName,
        category: record.category,
        date: record.date,
        status: record.status,
      },
    });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
});

const SHIFT_INPUT_MAP = {
  A: 'A',
  B: 'B',
  C: 'C',
  G: 'G',
  WO: 'WO',
  'WEEK OFF': 'WO',
  WEEK_OFF: 'WO',
  WEEKOFF: 'WO',
  L: 'L',
  LEAVE: 'L',
  '12HRS': '12HRS',
  '12 HOURS': '12HRS',
  '12 HRS': '12HRS',
  '12H': '12HRS',
};

function normalizeAttendanceShift(raw) {
  const key = String(raw || '').trim().toUpperCase();
  return SHIFT_INPUT_MAP[key] || '';
}

function getAttendanceStatusFromShift(shiftCode) {
  if (shiftCode === 'WO') return 'Week Off';
  if (shiftCode === 'L') return 'Leave';
  if (['A', 'B', 'C', 'G', '12HRS'].includes(shiftCode)) return 'Present';
  return 'Present';
}

function formatShiftLabelForUser(shiftCode) {
  if (shiftCode === 'WO') return 'Week Off';
  if (shiftCode === 'L') return 'Leave';
  if (shiftCode === '12HRS') return '12 Hours';
  return `${shiftCode} Shift`;
}

// 6. Public Attendance Submission (Authenticated via verified QR confirmToken; server-side timestamp & DB lookup)
router.post('/public/qr/attendance', qrSubmitLimiter, async (req, res) => {
  try {
    const body = req.body || {};
    const trainee = await verifyQrConfirmToken(body.confirmToken, 'attendance');

    const canonicalShift = normalizeAttendanceShift(body.shift);
    if (!canonicalShift || !VALID_ATTENDANCE_SHIFTS.includes(canonicalShift)) {
      return res.status(400).json({
        error: 'Please select a valid shift (A, B, C, Week Off, Leave, G, or 12 Hours).',
      });
    }

    const attendanceDate = todayStr();
    const serverNow = new Date();
    const attendanceStatus = getAttendanceStatusFromShift(canonicalShift);

    const traineeFilter = [];
    if (trainee.qrId) traineeFilter.push({ qrId: trainee.qrId });
    if (trainee.traineeId) traineeFilter.push({ traineeId: trainee.traineeId });
    const identityQuery = traineeFilter.length > 0 ? { $or: traineeFilter } : { traineeId: trainee.traineeId };

    // Prevent duplicate attendance for the same trainee, date, and shift
    const existingSameShift = await Attendance.findOne({
      ...identityQuery,
      date: attendanceDate,
      shift: canonicalShift,
    }).lean();

    if (existingSameShift) {
      return res.status(409).json({
        duplicate: true,
        error: `Attendance already marked: ${trainee.name} is already recorded for ${formatShiftLabelForUser(canonicalShift)} on ${attendanceDate}.`,
        existingRecord: {
          date: existingSameShift.date,
          shift: existingSameShift.shift,
          status: existingSameShift.attendanceStatus || getAttendanceStatusFromShift(existingSameShift.shift),
          scannedAt: existingSameShift.scannedAt,
        },
      });
    }

    // Prevent duplicate shift conflict on the same date (consistent with attendanceRoutes rules)
    const existingOtherShift = await Attendance.findOne({
      ...identityQuery,
      date: attendanceDate,
    }).lean();

    const isAllowed12HrsOverlap =
      canonicalShift === '12HRS' && ['A', 'B', 'C', 'G'].includes(existingOtherShift?.shift);

    if (existingOtherShift && !isAllowed12HrsOverlap) {
      return res.status(409).json({
        duplicate: true,
        error: `Duplicate attendance blocked: ${trainee.name} already has ${formatShiftLabelForUser(existingOtherShift.shift)} recorded for ${attendanceDate}.`,
        existingRecord: {
          date: existingOtherShift.date,
          shift: existingOtherShift.shift,
          status: existingOtherShift.attendanceStatus || getAttendanceStatusFromShift(existingOtherShift.shift),
          scannedAt: existingOtherShift.scannedAt,
        },
      });
    }

    // Never trust traineeName, hostel, roomNo, date or time from client — always use MongoDB trainee + server timestamp
    const newRecord = await Attendance.create({
      traineeId: trainee.traineeId || '',
      qrId: trainee.qrId || '',
      traineeName: trainee.name || '',
      hostel: trainee.hostel || '',
      hostelId: trainee.hostelId || '',
      roomNo: trainee.roomNo || '',
      date: attendanceDate,
      shift: canonicalShift,
      status: canonicalShift,
      attendanceStatus,
      method: 'QR_SCAN',
      scannedAt: serverNow,
      markedBy: `${trainee.name} (QR Self-Service)`,
    });

    await bumpRev();

    return res.status(201).json({
      ok: true,
      message: `Attendance submitted successfully for ${trainee.name} (${formatShiftLabelForUser(canonicalShift)} · ${attendanceStatus}).`,
      record: {
        id: String(newRecord._id),
        traineeId: newRecord.traineeId,
        qrId: newRecord.qrId,
        traineeName: trainee.name,
        hostel: newRecord.hostel,
        roomNo: newRecord.roomNo,
        shift: newRecord.shift,
        shiftLabel: formatShiftLabelForUser(newRecord.shift),
        attendanceStatus,
        date: newRecord.date,
        scannedAt: newRecord.scannedAt,
      },
    });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({
        duplicate: true,
        error: 'Duplicate attendance prevented: Attendance has already been recorded for this shift and date.',
      });
    }
    return res.status(err.status || 500).json({ error: err.message || 'Failed to record attendance.' });
  }
});

export default router;
