// middleware/roles.js
const roles = {
  admin: ['admin'],
  manager: ['admin', 'manager'],
  assistant: ['admin', 'manager', 'assistant']
};

// Check if user has required role
const hasRole = (allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ 
        message: 'Non autorisé' 
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ 
        message: 'Accès interdit - Droits insuffisants' 
      });
    }

    next();
  };
};

// Role-specific middleware
const isAdmin = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ message: 'Non autorisé' });
  }

  if (req.user.role !== 'admin') {
    return res.status(403).json({ 
      message: 'Accès réservé aux administrateurs' 
    });
  }

  next();
};

const isManager = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ message: 'Non autorisé' });
  }

  if (!['admin', 'manager'].includes(req.user.role)) {
    return res.status(403).json({ 
      message: 'Accès réservé aux gestionnaires' 
    });
  }

  next();
};

const isAssistant = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ message: 'Non autorisé' });
  }

  if (!['admin', 'manager', 'assistant'].includes(req.user.role)) {
    return res.status(403).json({ 
      message: 'Accès interdit' 
    });
  }

  next();
};

module.exports = {
  hasRole,
  isAdmin,
  isManager,
  isAssistant
};