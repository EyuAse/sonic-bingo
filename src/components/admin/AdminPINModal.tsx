import React, { useState } from 'react';
import { useAdmin } from '../../context/AdminContext.tsx';
import { useApp } from '../../context/AppContext.tsx';

export const AdminPINModal: React.FC = () => {
  const { loginAdmin } = useAdmin();
  const { switchPage, showToast } = useApp();
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState(false);

  const handleBackToGame = () => {
    window.location.hash = '';
    switchPage('games');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim() || isSubmitting) return;

    setIsSubmitting(true);
    setError(false);
    try {
      const ok = await loginAdmin(password);
      if (ok) {
        showToast('🔓 Admin Portal Unlocked');
      } else {
        setError(true);
        showToast('❌ Incorrect Admin password');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="admin-pin-overlay">
      <div className="admin-pin-card">
        <div className="pin-brand-header">
          <div className="pin-brand-icon">
            <i className="fa-solid fa-shield-halved"></i>
          </div>
          <h2 className="pin-brand-title">
            <span className="text-white">SONIC</span> <span className="text-gold">BINGO</span>
          </h2>
          <span className="pin-portal-badge">PRIVATE ADMIN PORTAL</span>
        </div>

        <p className="pin-prompt">Enter Admin Security Password to access system controls</p>

        <form onSubmit={handleSubmit}>
          <div
            className={error ? 'shake-error' : ''}
            style={{
              position: 'relative',
              marginBottom: '16px'
            }}
          >
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (error) setError(false);
              }}
              placeholder="Enter Admin Security Password"
              autoComplete="current-password"
              autoFocus
              style={{
                width: '100%',
                padding: '13px 44px 13px 16px',
                borderRadius: '12px',
                border: error ? '1.5px solid #ef4444' : '1.5px solid #cbd5e1',
                background: '#1e293b',
                color: '#f8fafc',
                fontSize: '0.95rem',
                fontWeight: 600,
                outline: 'none',
                boxSizing: 'border-box'
              }}
            />
            <button
              type="button"
              onClick={() => setShowPassword(prev => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              style={{
                position: 'absolute',
                right: '12px',
                top: '50%',
                transform: 'translateY(-50%)',
                background: 'transparent',
                border: 'none',
                color: '#94a3b8',
                cursor: 'pointer',
                fontSize: '1rem',
                padding: '4px'
              }}
            >
              <i className={`fa-solid ${showPassword ? 'fa-eye-slash' : 'fa-eye'}`}></i>
            </button>
          </div>

          {error && <p className="pin-error-text">⚠️ Invalid Admin password</p>}

          <div className="pin-actions-row">
            <button type="button" className="btn-pin-cancel" onClick={handleBackToGame}>
              <i className="fa-solid fa-arrow-left"></i> Exit to Games
            </button>
            <button
              type="submit"
              className="btn-pin-unlock"
              disabled={!password.trim() || isSubmitting}
            >
              <i className={`fa-solid ${isSubmitting ? 'fa-spinner fa-spin' : 'fa-lock-open'}`}></i>{' '}
              {isSubmitting ? 'Verifying...' : 'Unlock'}
            </button>
          </div>
        </form>

        <div className="pin-footer-hint">
          <span>Protected by Sonic Bingo Engine V3 Security</span>
        </div>
      </div>
    </div>
  );
};
