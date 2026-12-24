import React, { useState } from 'react';
import { useAdmin } from '../../context/AdminContext.tsx';
import { useApp } from '../../context/AppContext.tsx';

export const AdminPINModal: React.FC = () => {
  const { loginAdmin } = useAdmin();
  const { switchPage, showToast } = useApp();
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleBackToGame = () => {
    window.location.hash = '';
    switchPage('games');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = password.trim();
    if (!clean || isSubmitting) return;

    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      const ok = await loginAdmin(clean);
      if (ok) {
        showToast('🔓 Admin Portal Unlocked');
      } else {
        setErrorMsg('Invalid Admin password');
        showToast('❌ Incorrect Admin password');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="admin-pin-overlay">
      <form className="admin-pin-card" onSubmit={handleSubmit}>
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

        <div style={{ position: 'relative', margin: '14px 0' }}>
          <input
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (errorMsg) setErrorMsg(null);
            }}
            placeholder="Enter Admin password"
            autoFocus
            autoComplete="current-password"
            style={{
              width: '100%',
              padding: '12px 42px 12px 14px',
              borderRadius: '10px',
              border: errorMsg ? '1px solid #ef4444' : '1px solid rgba(255,255,255,0.18)',
              background: 'rgba(15, 23, 42, 0.85)',
              color: '#ffffff',
              fontSize: '15px',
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
              right: '10px',
              top: '50%',
              transform: 'translateY(-50%)',
              background: 'transparent',
              border: 'none',
              color: '#94a3b8',
              cursor: 'pointer',
              padding: '4px'
            }}
          >
            <i className={`fa-solid ${showPassword ? 'fa-eye-slash' : 'fa-eye'}`}></i>
          </button>
        </div>

        {errorMsg && <p className="pin-error-text">⚠️ {errorMsg}</p>}

        <div className="pin-actions-row">
          <button type="button" className="btn-pin-cancel" onClick={handleBackToGame}>
            <i className="fa-solid fa-arrow-left"></i> Exit to Games
          </button>
          <button
            type="submit"
            className="btn-pin-unlock"
            disabled={!password.trim() || isSubmitting}
          >
            <i className="fa-solid fa-lock-open"></i> {isSubmitting ? 'Verifying...' : 'Unlock'}
          </button>
        </div>

        <div className="pin-footer-hint">
          <span>Protected by Sonic Bingo Engine V3 Security</span>
        </div>
      </form>
    </div>
  );
};
