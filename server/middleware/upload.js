// middleware/upload.js
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// Storage directory OUTSIDE public folder (Section 4.5 requirement)
const storageDir = process.env.FILE_STORAGE_PATH || '/var/data/crm/uploads';

// Ensure directory exists with restricted permissions
if (!fs.existsSync(storageDir)) {
  fs.mkdirSync(storageDir, { recursive: true, mode: 0o750 });
}

// Create subdirectories for different document types
const createDirIfNotExists = (dir) => {
  const fullPath = path.join(storageDir, dir);
  if (!fs.existsSync(fullPath)) {
    fs.mkdirSync(fullPath, { mode: 0o750 });
  }
  return fullPath;
};

// Create standard directories
createDirIfNotExists('passeports');
createDirIfNotExists('nnc1');
createDirIfNotExists('incorporation');
createDirIfNotExists('br');
createDirIfNotExists('annual_returns');
createDirIfNotExists('kyc');
createDirIfNotExists('other');

// Configure storage
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    // Determine subfolder based on document type or client
    const documentType = req.body.documentType || 'other';
    let subfolder = documentType;

    // If client-specific folder is needed
    if (req.params.clientId) {
      const clientDir = path.join(storageDir, 'clients', req.params.clientId);
      if (!fs.existsSync(clientDir)) {
        fs.mkdirSync(clientDir, { recursive: true, mode: 0o750 });
      }
      cb(null, clientDir);
    } 
    // If company-specific folder is needed
    else if (req.params.companyId) {
      const companyDir = path.join(storageDir, 'companies', req.params.companyId);
      if (!fs.existsSync(companyDir)) {
        fs.mkdirSync(companyDir, { recursive: true, mode: 0o750 });
      }
      cb(null, companyDir);
    }
    // Otherwise use type-based folder
    else {
      const typeDir = path.join(storageDir, subfolder);
      createDirIfNotExists(subfolder);
      cb(null, typeDir);
    }
  },
  filename: (req, file, cb) => {
    // Generate secure random filename
    const randomName = crypto.randomBytes(16).toString('hex');
    const ext = path.extname(file.originalname).toLowerCase();
    
    // Add timestamp to ensure uniqueness
    const timestamp = Date.now();
    const filename = `${randomName}-${timestamp}${ext}`;
    
    cb(null, filename);
  }
});

// File filter - validate by extension and MIME type
const fileFilter = (req, file, cb) => {
  const allowedMimes = [
    'image/jpeg', 
    'image/jpg', 
    'image/png', 
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ];
  
  const allowedExts = [
    '.jpg', '.jpeg', '.png', '.pdf', 
    '.doc', '.docx'
  ];
  
  const ext = path.extname(file.originalname).toLowerCase();
  const isValidExt = allowedExts.includes(ext);
  const isValidMime = allowedMimes.includes(file.mimetype);
  
  if (isValidExt && isValidMime) {
    cb(null, true);
  } else {
    cb(new Error('Type de fichier invalide. Formats autorisés: JPG, PNG, PDF, DOC, DOCX'), false);
  }
};

// Check file signature (magic numbers) for additional security
const checkFileSignature = (filePath, expectedType) => {
  try {
    const buffer = Buffer.alloc(8);
    const fd = fs.openSync(filePath, 'r');
    fs.readSync(fd, buffer, 0, 8, 0);
    fs.closeSync(fd);
    
    const signatures = {
      pdf: Buffer.from([0x25, 0x50, 0x44, 0x46]), // %PDF
      jpg: Buffer.from([0xFF, 0xD8, 0xFF]),
      png: Buffer.from([0x89, 0x50, 0x4E, 0x47]),
      doc: Buffer.from([0xD0, 0xCF, 0x11, 0xE0]), // Old DOC
      docx: Buffer.from([0x50, 0x4B, 0x03, 0x04]) // DOCX (ZIP)
    };
    
    for (const [type, signature] of Object.entries(signatures)) {
      if (buffer.slice(0, signature.length).equals(signature)) {
        return true;
      }
    }
    
    return false;
  } catch (error) {
    console.error('Error checking file signature:', error);
    return false;
  }
};

// Virus scan placeholder (you can integrate ClamAV here)
const scanForViruses = async (filePath) => {
  // TODO: Integrate with ClamAV or other virus scanner
  // For now, return true (safe)
  return true;
};

// Configure multer with all security measures
const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB max (Section 4.5)
    files: 1 // Only 1 file per request
  }
});

// Middleware to validate file after upload (signature check)
const validateFile = async (req, res, next) => {
  if (!req.file) {
    return next();
  }

  try {
    // Check file signature
    const isValidSignature = checkFileSignature(req.file.path);
    if (!isValidSignature) {
      // Delete invalid file
      fs.unlinkSync(req.file.path);
      return res.status(400).json({ 
        message: 'Fichier corrompu ou invalide' 
      });
    }

    // Scan for viruses
    const isClean = await scanForViruses(req.file.path);
    if (!isClean) {
      fs.unlinkSync(req.file.path);
      return res.status(400).json({ 
        message: 'Fichier rejeté pour raisons de sécurité' 
      });
    }

    next();
  } catch (error) {
    // Clean up on error
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    next(error);
  }
};

module.exports = { 
  upload, 
  validateFile,
  storageDir 
};