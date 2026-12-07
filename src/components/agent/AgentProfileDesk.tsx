import React, { useState, useEffect } from 'react';
import { apiClient } from '../../services/apiClient.ts';
import { useAdmin } from '../../context/AdminContext.tsx';
import { usePWAInstall } from '../../hooks/usePWAInstall.ts';
import { IOSPWAInstallModal } from './IOSPWAInstallModal.tsx';
import { PWASuccessModal } from './PWASuccessModal.tsx';

interface AgentProfileDeskProps {
  profile: any;
  showToast: (msg: string) => void;
  onRefreshProfile?: () => void;
  onNavigateTab?: (tab: any) => void;
  openMobile?: () => void;
}

export const AgentProfileDesk: React.FC<AgentProfileDeskProps> = ({
  profile,
  showToast,
  onRefreshProfile,
  onNavigateTab,
  openMobile
}) => {
  const { registerBonus } = useAdmin();
  const {
    canInstall,
    isInstalled,
    isStandalone,
    isInstalling,
    showSuccessModal,
    setShowSuccessModal,
    showIOSModal,
    setShowIOSModal,
    triggerInstall,
    openApp
  } = usePWAInstall();
  const [showManualGuide, setShowManualGuide] = useState(false);

  // Security PIN State
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [isUpdatingPin, setIsUpdatingPin] = useState(false);

  // Telegram Support Username State
  const [telegramUsername, setTelegramUsername] = useState<string>(profile?.telegramUsername || '');
  const [isUpdatingTelegram, setIsUpdatingTelegram] = useState(false);

  useEffect(() => {
    setTelegramUsername(profile?.telegramUsername || '');
  }, [profile?.telegramUsername]);

  // Password Visibility Toggles
  const [showCurrentPin, setShowCurrentPin] = useState(false);
  const [showNewPin, setShowNewPin] = useState(false);
  const [showConfirmPin, setShowConfirmPin] = useState(false);

  // Referral Deep Link & QR
  const inviteLink = profile?.inviteLink || (profile?.agentCode ? `https://t.me/sonicbingobot?start=agent_${profile.agentCode}` : '');
  const qrUrl = inviteLink
    ? `https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=12&data=${encodeURIComponent(inviteLink)}`
    : '';

  const handleCopyLink = () => {
    if (!inviteLink) return;
    navigator.clipboard.writeText(inviteLink);
    showToast('📋 Agency referral link copied to clipboard!');
  };

  const handleCopyCode = () => {
    const code = profile?.agentCode || 'AGT-CODE';
    navigator.clipboard.writeText(code);
    showToast(`📋 Agent code ${code} copied!`);
  };

  const handleCopyPhone = () => {
    const phone = profile?.phone || '';
    if (!phone) return;
    navigator.clipboard.writeText(phone);
    showToast(`📋 Phone number ${phone} copied!`);
  };

  // Real PIN Update Handler
  const handlePinUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedNew = newPin.trim();
    const trimmedConfirm = confirmPin.trim();
    const trimmedCurrent = currentPin.trim();

    if (!trimmedCurrent) {
      showToast('❌ Please enter your current Password/PIN or agent code');
      return;
    }
    if (!trimmedNew || trimmedNew.length < 4 || trimmedNew.length > 32) {
      showToast('❌ New Password/PIN must be between 4 and 32 characters');
      return;
    }
    if (trimmedNew !== trimmedConfirm) {
      showToast('❌ New Password/PIN and confirmation do not match');
      return;
    }

    try {
      setIsUpdatingPin(true);
      const res = await apiClient.agent.updatePin({
        currentPin: trimmedCurrent,
        newPin: trimmedNew
      });

      if (res.success) {
        showToast(`🔐 ${res.message || 'Security PIN updated successfully!'}`);
        setCurrentPin('');
        setNewPin('');
        setConfirmPin('');
        if (onRefreshProfile) onRefreshProfile();
      } else {
        showToast(`❌ ${res.error || 'Failed to update PIN'}`);
      }
    } catch (err: any) {
      console.error('Failed to update PIN:', err);
      showToast(`❌ ${err.message || 'Failed to update security PIN'}`);
    } finally {
      setIsUpdatingPin(false);
    }
  };

  // Telegram Support @username Update Handler
  const handleTelegramUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = telegramUsername.trim().replace(/^@+/, '');
    if (cleaned && !/^[a-zA-Z0-9_]{5,32}$/.test(cleaned)) {
      showToast('❌ Telegram username must be 5–32 characters (letters, numbers, underscores)');
      return;
    }

    try {
      setIsUpdatingTelegram(true);
      const res = await apiClient.agent.updateTelegramUsername(cleaned);
      if (res.success) {
        setTelegramUsername(res.telegramUsername || '');
        showToast(`✈️ ${res.message || 'Telegram support username saved!'}`);
        if (onRefreshProfile) onRefreshProfile();
      } else {
        showToast(`❌ ${res.error || 'Failed to save Telegram username'}`);
      }
    } catch (err: any) {
      showToast(`❌ ${err.message || 'Failed to save Telegram username'}`);
    } finally {
      setIsUpdatingTelegram(false);
    }
  };

  const walletBalance = Number(profile?.walletBalance || 0);
  const lowThreshold = Number(profile?.lowBalanceThreshold || 5000);
  const isLowFloat = walletBalance <= lowThreshold;

  return (
    <div className="sonic-desk-container" style={{ maxWidth: '1240px', margin: '0 auto' }}>
      {openMobile && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
          <button
            type="button"
            className="enqu-menu-btn"
            onClick={openMobile}
            title="Open navigation menu"
            aria-label="Open navigation menu"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>
          <span style={{ fontSize: 18, fontWeight: 800, color: '#0f172a' }}>Agent Settings</span>
        </div>
      )}

      {/* ====================================================================
          1. FINTECH HERO IDENTITY CARD
          Separates Agent Code from Phone Number, with Glowing Badges & Live Float
          ==================================================================== */}
      <div
        className="sonic-white-card"
        style={{
          background: 'linear-gradient(180deg, #ffffff 0%, #fafafa 100%)',
          border: '1px solid #e2e8f0',
          borderRadius: '20px',
          padding: '24px 28px',
          marginBottom: '20px',
          boxShadow: '0 8px 24px -4px rgba(0, 0, 0, 0.04)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '20px' }}>

          {/* Left: Agent Profile Info */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>
            <div
              style={{
                width: '68px',
                height: '68px',
                borderRadius: '18px',
                background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '32px',
                boxShadow: '0 8px 20px rgba(245, 158, 11, 0.35)',
                color: '#ffffff',
                border: '2px solid rgba(255, 255, 255, 0.6)',
                flexShrink: 0
              }}
            >
              👑
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <h1 style={{ fontSize: '22px', fontWeight: 900, color: '#0f172a', margin: 0, letterSpacing: '-0.4px' }}>
                  {profile?.fullName || 'Sonic Authorized Agent'}
                </h1>

                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '3px 10px',
                    borderRadius: '20px',
                    fontSize: '11px',
                    fontWeight: 800,
                    letterSpacing: '0.4px',
                    background: '#ecfdf5',
                    color: '#065f46',
                    border: '1px solid #a7f3d0'
                  }}
                >
                  <span
                    style={{
                      width: '7px',
                      height: '7px',
                      borderRadius: '50%',
                      background: '#10b981',
                      boxShadow: '0 0 6px rgba(16, 185, 129, 0.6)'
                    }}
                  />
                  AUTHORIZED AGENT
                </span>
              </div>

              {/* Badges Row - Cleanly Separated */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '10px', flexWrap: 'wrap' }}>
                {/* Agent Code Badge */}
                <button
                  type="button"
                  onClick={handleCopyCode}
                  title="Click to copy Agent Code"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '4px 10px',
                    borderRadius: '8px',
                    background: '#fffbeb',
                    border: '1px solid #fde68a',
                    color: '#b45309',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    transition: 'all 0.15s ease'
                  }}
                >
                  <i className="fa-solid fa-id-badge" style={{ fontSize: '11px' }}></i>
                  <span>{profile?.agentCode || 'AGT-CODE'}</span>
                  <i className="fa-regular fa-copy" style={{ fontSize: '10px', opacity: 0.7 }}></i>
                </button>

                {/* Phone Badge */}
                <button
                  type="button"
                  onClick={handleCopyPhone}
                  title="Click to copy phone number"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '4px 10px',
                    borderRadius: '8px',
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    color: '#475569',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  <i className="fa-solid fa-phone" style={{ fontSize: '11px', color: '#64748b' }}></i>
                  <span>{profile?.phone || 'No phone set'}</span>
                </button>

                {/* VIP Partner Tier Badge */}
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    padding: '4px 10px',
                    borderRadius: '8px',
                    background: '#f1f5f9',
                    border: '1px solid #e2e8f0',
                    color: '#334155',
                    fontSize: '11px',
                    fontWeight: 800
                  }}
                >
                  <i className="fa-solid fa-star" style={{ color: '#f59e0b', fontSize: '10px' }}></i>
                  VIP Tier 1 Cashier
                </span>
              </div>
            </div>
          </div>

          {/* Right: Working Float Balance Liquidity Card */}
          <div
            style={{
              background: '#ffffff',
              border: isLowFloat ? '1px solid #fca5a5' : '1px solid #e2e8f0',
              borderRadius: '16px',
              padding: '14px 20px',
              minWidth: '240px',
              boxShadow: '0 4px 14px rgba(0, 0, 0, 0.03)',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                Operational Working Float
              </span>
              <span
                style={{
                  fontSize: '10px',
                  fontWeight: 800,
                  padding: '2px 6px',
                  borderRadius: '6px',
                  background: isLowFloat ? '#fee2e2' : '#ecfdf5',
                  color: isLowFloat ? '#dc2626' : '#059669'
                }}
              >
                {isLowFloat ? '⚠️ Low Reserve' : '🟢 Healthy'}
              </span>
            </div>

            <div style={{ fontSize: '24px', fontWeight: 900, color: '#0f172a', letterSpacing: '-0.5px' }}>
              {walletBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{' '}
              <span style={{ fontSize: '14px', color: '#94a3b8', fontWeight: 700 }}>ETB</span>
            </div>

            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('recharge')}
                style={{
                  marginTop: '4px',
                  background: '#f8fafc',
                  border: '1px solid #cbd5e1',
                  borderRadius: '8px',
                  padding: '6px 12px',
                  fontSize: '11px',
                  fontWeight: 800,
                  color: '#0284c7',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '5px',
                  transition: 'all 0.15s ease'
                }}
              >
                <i className="fa-solid fa-bolt"></i> Replenish Float
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ====================================================================
          2. TWO-COLUMN GRID: ONBOARDING QR & SECURITY PIN TERMINAL
          ==================================================================== */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: '20px', marginBottom: '24px' }}>

        {/* CARD A: AGENCY REFERRAL & ONBOARDING QR */}
        <div
          className="sonic-white-card"
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            borderRadius: '20px',
            border: '1px solid #e2e8f0',
            padding: '24px',
            boxShadow: '0 4px 18px rgba(0, 0, 0, 0.03)'
          }}
        >
          <div>
            {/* Card Header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '10px',
                    background: '#fef3c7',
                    color: '#d97706',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '14px'
                  }}
                >
                  <i className="fa-solid fa-qrcode"></i>
                </span>
                <h2 style={{ fontSize: '16px', fontWeight: 900, color: '#0f172a', margin: 0 }}>
                  Agency Referral & QR Code
                </h2>
              </div>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 800,
                  padding: '3px 8px',
                  borderRadius: '8px',
                  background: '#fef3c7',
                  color: '#b45309'
                }}
              >
                +{registerBonus} ETB Player Bonus
              </span>
            </div>

            <p style={{ fontSize: '13px', color: '#64748b', lineHeight: 1.5, margin: '0 0 18px 0' }}>
              Display this official QR code at your shop counter. When players scan, they are instantly registered to your agency and receive a <strong>{registerBonus} ETB bonus</strong>! You earn a 10% referral bonus on their first deposit.
            </p>

            {/* High-Res QR Code Frame */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: '18px' }}>
              <div
                style={{
                  padding: '16px',
                  background: '#ffffff',
                  borderRadius: '20px',
                  border: '2px solid #f1f5f9',
                  boxShadow: '0 8px 24px rgba(0, 0, 0, 0.06)',
                  textAlign: 'center'
                }}
              >
                {qrUrl ? (
                  <img
                    src={qrUrl}
                    alt="Agent Counter Referral QR Code"
                    style={{ width: '190px', height: '190px', display: 'block', borderRadius: '10px' }}
                  />
                ) : (
                  <div style={{ width: '190px', height: '190px', background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#94a3b8' }}>
                    Generating QR...
                  </div>
                )}
                <div style={{ fontSize: '11px', fontWeight: 800, color: '#64748b', marginTop: '10px', letterSpacing: '0.3px' }}>
                  📱 SCAN WITH TELEGRAM CAMERA
                </div>
              </div>
            </div>

            {/* Referral Link Box */}
            <div
              style={{
                background: '#f8fafc',
                padding: '12px 14px',
                borderRadius: '12px',
                border: '1px solid #e2e8f0',
                marginBottom: '18px'
              }}
            >
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 800, textTransform: 'uppercase', marginBottom: '4px' }}>
                Telegram Deep Link:
              </div>
              <div
                style={{
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                  fontSize: '12px',
                  color: '#0f172a',
                  wordBreak: 'break-all',
                  fontWeight: 700,
                  lineHeight: 1.4
                }}
              >
                {inviteLink || 'Generating referral link...'}
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="sonic-btn-gold"
              style={{ flex: 1, minWidth: '160px', padding: '12px 16px', fontSize: '13px' }}
              onClick={handleCopyLink}
            >
              <i className="fa-regular fa-copy"></i> Copy Deep Link
            </button>

            <a
              href={qrUrl}
              download={`Sonic_Agency_${profile?.agentCode || 'Counter_QR'}.png`}
              target="_blank"
              rel="noreferrer"
              style={{
                background: '#ffffff',
                border: '1px solid #cbd5e1',
                borderRadius: '12px',
                padding: '12px 18px',
                fontSize: '13px',
                fontWeight: 800,
                color: '#334155',
                textDecoration: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                boxShadow: '0 2px 6px rgba(0,0,0,0.03)',
                transition: 'all 0.15s ease'
              }}
            >
              <i className="fa-solid fa-download"></i> Save QR Poster
            </a>
          </div>
        </div>

        {/* CARD B: AGENT TERMINAL SECURITY PIN */}
        <div
          className="sonic-white-card"
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            borderRadius: '20px',
            border: '1px solid #e2e8f0',
            padding: '24px',
            boxShadow: '0 4px 18px rgba(0, 0, 0, 0.03)'
          }}
        >
          <div>
            {/* Card Header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '10px',
                    background: '#e0f2fe',
                    color: '#0284c7',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '14px'
                  }}
                >
                  <i className="fa-solid fa-shield-halved"></i>
                </span>
                <h2 style={{ fontSize: '16px', fontWeight: 900, color: '#0f172a', margin: 0 }}>
                  Terminal Security PIN
                </h2>
              </div>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 800,
                  padding: '3px 8px',
                  borderRadius: '8px',
                  background: '#e0f2fe',
                  color: '#0369a1'
                }}
              >
                Bcrypt Encrypted
              </span>
            </div>

            <p style={{ fontSize: '13px', color: '#64748b', lineHeight: 1.5, margin: '0 0 18px 0' }}>
              Protect your agent account by setting a secure Password or 4-digit PIN for session authorization and cash-out counter payouts.
            </p>

            {/* Real PIN/Password Update Form */}
            <form onSubmit={handlePinUpdate}>
              {/* Field 1: Current Password / PIN */}
              <div style={{ marginBottom: '14px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#334155', marginBottom: '6px' }}>
                  Current Password, PIN or Agent Code
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showCurrentPin ? 'text' : 'password'}
                    className="sonic-input-field"
                    placeholder="Enter current password, PIN or agent code"
                    value={currentPin}
                    onChange={e => setCurrentPin(e.target.value)}
                    required
                    style={{ paddingRight: '42px', fontSize: '14px', letterSpacing: showCurrentPin ? 'normal' : '2px' }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPin(!showCurrentPin)}
                    style={{
                      position: 'absolute',
                      right: '12px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'none',
                      border: 'none',
                      color: '#94a3b8',
                      cursor: 'pointer',
                      fontSize: '14px'
                    }}
                  >
                    <i className={showCurrentPin ? 'fa-solid fa-eye-slash' : 'fa-solid fa-eye'}></i>
                  </button>
                </div>
              </div>

              {/* Field 2: New Password / PIN */}
              <div style={{ marginBottom: '14px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#334155', marginBottom: '6px' }}>
                  New Password or Security PIN
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showNewPin ? 'text' : 'password'}
                    maxLength={32}
                    className="sonic-input-field"
                    placeholder="Enter new password or PIN (min 4 chars)"
                    value={newPin}
                    onChange={e => setNewPin(e.target.value)}
                    required
                    style={{ paddingRight: '42px', fontSize: '14px', letterSpacing: showNewPin ? 'normal' : '2px' }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPin(!showNewPin)}
                    style={{
                      position: 'absolute',
                      right: '12px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'none',
                      border: 'none',
                      color: '#94a3b8',
                      cursor: 'pointer',
                      fontSize: '14px'
                    }}
                  >
                    <i className={showNewPin ? 'fa-solid fa-eye-slash' : 'fa-solid fa-eye'}></i>
                  </button>
                </div>
              </div>

              {/* Field 3: Confirm PIN / Password */}
              <div style={{ marginBottom: '20px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#334155', marginBottom: '6px' }}>
                  Confirm New Password or PIN
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showConfirmPin ? 'text' : 'password'}
                    maxLength={32}
                    className="sonic-input-field"
                    placeholder="Re-enter new password or PIN"
                    value={confirmPin}
                    onChange={e => setConfirmPin(e.target.value)}
                    required
                    style={{ paddingRight: '42px', fontSize: '14px', letterSpacing: showConfirmPin ? 'normal' : '2px' }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPin(!showConfirmPin)}
                    style={{
                      position: 'absolute',
                      right: '12px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'none',
                      border: 'none',
                      color: '#94a3b8',
                      cursor: 'pointer',
                      fontSize: '14px'
                    }}
                  >
                    <i className={showConfirmPin ? 'fa-solid fa-eye-slash' : 'fa-solid fa-eye'}></i>
                  </button>
                </div>
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                className="sonic-btn-gold"
                style={{ width: '100%', padding: '13px', fontSize: '13px' }}
                disabled={isUpdatingPin}
              >
                {isUpdatingPin ? (
                  <>
                    <i className="fa-solid fa-spinner fa-spin"></i> Updating Security PIN...
                  </>
                ) : (
                  <>
                    <i className="fa-solid fa-lock"></i> Update Terminal PIN
                  </>
                )}
              </button>
            </form>
          </div>

          {/* Security Notice */}
          <div style={{ marginTop: '16px', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '11px', color: '#64748b' }}>
            <i className="fa-solid fa-circle-check" style={{ color: '#10b981' }}></i>
            <span>PIN is salted & hashed via bcrypt. Admins cannot view your PIN.</span>
          </div>
        </div>
      </div>

      {/* ====================================================================
          2B. TELEGRAM SUPPORT HANDLE (PLAYER DEPOSIT SUPPORT)
          ==================================================================== */}
      <div
        className="sonic-white-card"
        style={{
          borderRadius: '20px',
          border: '1px solid #e2e8f0',
          padding: '24px',
          marginBottom: '24px',
          boxShadow: '0 4px 18px rgba(0, 0, 0, 0.03)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '10px',
                background: '#e0f2fe',
                color: '#0284c7',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '15px'
              }}
            >
              <i className="fa-brands fa-telegram"></i>
            </span>
            <div>
              <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 900, color: '#0f172a' }}>
                Telegram Deposit Support Handle
              </h2>
              <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#64748b' }}>
                Players assigned to you will see this Telegram link if their deposit needs manual help.
              </p>
            </div>
          </div>
          {telegramUsername.trim() && (
            <a
              href={`https://t.me/${telegramUsername.trim().replace(/^@+/, '')}`}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                fontSize: '12px',
                fontWeight: 700,
                color: '#0284c7',
                background: '#f0f9ff',
                border: '1px solid #bae6fd',
                borderRadius: '10px',
                padding: '6px 12px',
                textDecoration: 'none'
              }}
            >
              t.me/{telegramUsername.trim().replace(/^@+/, '')}
            </a>
          )}
        </div>

        <form onSubmit={handleTelegramUpdate} style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ position: 'relative', flex: '1 1 240px' }}>
            <span style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#64748b', fontWeight: 800 }}>@</span>
            <input
              type="text"
              value={telegramUsername.replace(/^@+/, '')}
              onChange={(e) => setTelegramUsername(e.target.value.replace(/^@+/, ''))}
              placeholder="e.g. Tsinat_Support"
              style={{
                width: '100%',
                padding: '10px 12px 10px 28px',
                borderRadius: '12px',
                border: '1px solid #cbd5e1',
                fontSize: '14px',
                fontWeight: 600,
                color: '#0f172a',
                boxSizing: 'border-box'
              }}
            />
          </div>
          <button
            type="submit"
            disabled={isUpdatingTelegram}
            style={{
              padding: '10px 18px',
              borderRadius: '12px',
              border: 'none',
              background: '#0284c7',
              color: '#fff',
              fontSize: '13px',
              fontWeight: 800,
              cursor: isUpdatingTelegram ? 'not-allowed' : 'pointer',
              opacity: isUpdatingTelegram ? 0.7 : 1
            }}
          >
            {isUpdatingTelegram ? 'Saving...' : 'Save Telegram'}
          </button>
        </form>
      </div>

      {/* ====================================================================
          3. AGENCY PARAMETERS & COMMISSION STRUCTURE (FINTECH CARDS)
          ==================================================================== */}
      <div
        className="sonic-white-card"
        style={{
          borderRadius: '20px',
          border: '1px solid #e2e8f0',
          padding: '24px',
          marginBottom: '24px',
          boxShadow: '0 4px 18px rgba(0, 0, 0, 0.03)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', flexWrap: 'wrap', gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '10px',
                background: '#ecfdf5',
                color: '#059669',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '14px'
              }}
            >
              <i className="fa-solid fa-chart-pie"></i>
            </span>
            <h2 style={{ fontSize: '16px', fontWeight: 900, color: '#0f172a', margin: 0 }}>
              Agency Parameters & Float Rewards
            </h2>
          </div>
          <span style={{ fontSize: '11px', fontWeight: 800, color: '#64748b' }}>
            Authoritative Settlement Rates
          </span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
          {/* Card 1: Upfront Float Bonus */}
          <div
            style={{
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '14px',
              padding: '16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 800, textTransform: 'uppercase' }}>
                Upfront Float Bonus
              </span>
              <span style={{ fontSize: '10px', fontWeight: 800, padding: '2px 6px', borderRadius: '6px', background: '#fef3c7', color: '#b45309' }}>
                Upfront
              </span>
            </div>
            <div style={{ fontSize: '22px', fontWeight: 900, color: '#d97706' }}>
              +{profile?.commissionRate || 5}.0%
            </div>
            <div style={{ fontSize: '11px', color: '#64748b', lineHeight: 1.4 }}>
              Added upfront to your wallet on verified recharges (e.g. 10,000 ETB + 5% = 10,500 ETB float).
            </div>
          </div>

          {/* Card 2: 10% First Deposit Referral */}
          <div
            style={{
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '14px',
              padding: '16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 800, textTransform: 'uppercase' }}>
                Player Referral Bonus
              </span>
              <span style={{ fontSize: '10px', fontWeight: 800, padding: '2px 6px', borderRadius: '6px', background: '#ecfdf5', color: '#059669' }}>
                Instant
              </span>
            </div>
            <div style={{ fontSize: '22px', fontWeight: 900, color: '#059669' }}>
              +10.0%
            </div>
            <div style={{ fontSize: '11px', color: '#64748b', lineHeight: 1.4 }}>
              Earned on recruited players' first deposits. Counter deposits transfer pure 1:1 float (0% fee).
            </div>
          </div>

          {/* Card 3: Low Float Alert Buffer */}
          <div
            style={{
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '14px',
              padding: '16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 800, textTransform: 'uppercase' }}>
                Low Float Alert
              </span>
              <span style={{ fontSize: '10px', fontWeight: 800, padding: '2px 6px', borderRadius: '6px', background: '#fee2e2', color: '#dc2626' }}>
                Warning Buffer
              </span>
            </div>
            <div style={{ fontSize: '22px', fontWeight: 900, color: '#dc2626' }}>
              {(profile?.lowBalanceThreshold || 5000).toLocaleString()} <span style={{ fontSize: '13px', color: '#94a3b8' }}>ETB</span>
            </div>
            <div style={{ fontSize: '11px', color: '#64748b', lineHeight: 1.4 }}>
              Terminal warning flags when liquidity drops below this safety buffer.
            </div>
          </div>

          {/* Card 4: Target Monthly Volume */}
          <div
            style={{
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '14px',
              padding: '16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 800, textTransform: 'uppercase' }}>
                Target Volume
              </span>
              <span style={{ fontSize: '10px', fontWeight: 800, padding: '2px 6px', borderRadius: '6px', background: '#e0f2fe', color: '#0284c7' }}>
                Monthly
              </span>
            </div>
            <div style={{ fontSize: '22px', fontWeight: 900, color: '#0f172a' }}>
              {(profile?.targetMonthly || 50000).toLocaleString()} <span style={{ fontSize: '13px', color: '#94a3b8' }}>ETB</span>
            </div>
            <div style={{ fontSize: '11px', color: '#64748b', lineHeight: 1.4 }}>
              Achieving target volume unlocks VIP tier status and higher rewards.
            </div>
          </div>
        </div>
      </div>

      {/* ====================================================================
          3. PWA STANDALONE MOBILE APP TERMINAL & INSTALLATION STATUS
          ==================================================================== */}
      <div
        className="sonic-white-card"
        style={{
          background: 'linear-gradient(180deg, #ffffff 0%, #fffcfc 100%)',
          border: '1px solid #fecaca',
          borderRadius: '20px',
          padding: '24px 28px',
          marginBottom: '24px',
          boxShadow: '0 4px 18px rgba(220, 38, 38, 0.05)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px', marginBottom: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '46px',
                height: '46px',
                borderRadius: '14px',
                backgroundColor: '#0f172a',
                border: '1.5px solid #f59e0b',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 4px 12px rgba(245, 158, 11, 0.25)',
                flexShrink: 0,
                overflow: 'hidden'
              }}
            >
              <img
                src="/icons/icon-192.png"
                alt="Sonic Agent"
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            </div>
            <div>
              <h2 style={{ fontSize: '17px', fontWeight: 900, color: '#0f172a', margin: 0 }}>
                Mobile App Terminal (PWA)
              </h2>
              <div style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>
                Install the terminal app to your home screen for rapid cashier and recharge operations.
              </div>
            </div>
          </div>

          {/* Status Badge */}
          <div>
            {isStandalone ? (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  background: '#ecfdf5',
                  color: '#059669',
                  border: '1px solid #a7f3d0',
                  padding: '6px 14px',
                  borderRadius: '20px',
                  fontSize: '12.5px',
                  fontWeight: 800
                }}
              >
                <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#10b981' }} />
                Installed (Standalone Terminal Active)
              </span>
            ) : (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  background: '#fffbeb',
                  color: '#b45309',
                  border: '1px solid #fde68a',
                  padding: '6px 14px',
                  borderRadius: '20px',
                  fontSize: '12.5px',
                  fontWeight: 800
                }}
              >
                <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#f59e0b' }} />
                Web Browser Mode (Not Installed)
              </span>
            )}
          </div>
        </div>

        {/* Action Bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '14px',
            padding: '16px',
            backgroundColor: '#f8fafc',
            borderRadius: '16px',
            border: '1px solid #e2e8f0',
            marginBottom: '14px'
          }}
        >
          <div style={{ flex: 1, minWidth: '240px', fontSize: '13px', color: '#475569', lineHeight: 1.45 }}>
            {isStandalone ? (
              <span>
                🎉 Terminal is installed on your device. You are operating directly in full-screen mode without browser bars.
              </span>
            ) : (
              <span>
                💡 Install the application to your home screen to operate full-screen just like a native app without browser bars.
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {isInstalling ? (
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  background: '#fef3c7',
                  color: '#b45309',
                  border: '1px solid #f59e0b',
                  padding: '10px 18px',
                  borderRadius: '12px',
                  fontSize: '13px',
                  fontWeight: 800
                }}
              >
                <i className="fa-solid fa-spinner fa-spin" style={{ color: '#d97706' }}></i>
                <span>Installing...</span>
              </div>
            ) : isStandalone ? (
              <button
                type="button"
                onClick={openApp}
                style={{
                  background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                  color: '#ffffff',
                  border: 'none',
                  padding: '10px 18px',
                  borderRadius: '12px',
                  fontSize: '13px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  boxShadow: '0 4px 12px rgba(16, 185, 129, 0.25)'
                }}
              >
                <span>🚀 Refresh Terminal</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={triggerInstall}
                style={{
                  background: 'linear-gradient(135deg, #dc2626 0%, #b91c1c 100%)',
                  color: '#ffffff',
                  border: 'none',
                  padding: '10px 20px',
                  borderRadius: '12px',
                  fontSize: '13px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  boxShadow: '0 4px 14px rgba(220, 38, 38, 0.35)',
                  transition: 'transform 0.15s, opacity 0.15s'
                }}
              >
                <i className="fa-solid fa-mobile-screen-button" style={{ color: '#fef08a' }}></i>
                <span>📱 Install App Terminal</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowManualGuide(!showManualGuide)}
              style={{
                background: '#ffffff',
                color: '#64748b',
                border: '1px solid #cbd5e1',
                padding: '10px 14px',
                borderRadius: '12px',
                fontSize: '12.5px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <span>{showManualGuide ? 'Hide Guide' : 'Installation Guide ℹ️'}</span>
            </button>
          </div>
        </div>

        {/* Collapsible Manual Instructions */}
        {showManualGuide && (
          <div
            style={{
              padding: '16px',
              backgroundColor: '#fffbeb',
              borderRadius: '14px',
              border: '1px solid #fef3c7',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              fontSize: '12.5px',
              color: '#78350f'
            }}
          >
            <div style={{ fontWeight: 800, fontSize: '13px', color: '#92400e' }}>
              💡 If automatic installation does not prompt, follow these 3 quick steps:
            </div>
            <div>
              <strong>🌐 Chrome (Android):</strong> Tap the 3 dots <strong>(⋮)</strong> in the top-right ➔ select <strong>'Install app'</strong> or <strong>'Add to Home screen'</strong>.
            </div>
            <div>
              <strong>🍏 Safari (iPhone):</strong> Tap the <strong>Share (⎋)</strong> icon at the bottom ➔ scroll down and select <strong>'Add to Home Screen' (➕)</strong> ➔ tap <strong>'Add'</strong> in the top-right.
            </div>
            <div>
              <strong>📱 Samsung Internet:</strong> Tap the menu <strong>(☰)</strong> at the bottom ➔ select <strong>'+ Add page to'</strong> ➔ tap <strong>'Home screen'</strong>.
            </div>
          </div>
        )}
      </div>

      {/* iOS & Android PWA Install Guide Modal */}
      <IOSPWAInstallModal isOpen={showIOSModal} onClose={() => setShowIOSModal(false)} />

      {/* PWA Success Completion Modal */}
      <PWASuccessModal isOpen={showSuccessModal} onClose={() => setShowSuccessModal(false)} onOpenApp={openApp} />

    </div>
  );
};
