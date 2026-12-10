import React from 'react';

export type LedgerPeriodType = 'today' | 'yesterday' | 'week' | 'month' | 'all' | 'custom';

interface PeriodFilterBarProps {
  period: LedgerPeriodType;
  customFrom: string;
  customTo: string;
  onPeriodChange: (p: LedgerPeriodType) => void;
  onCustomFromChange: (val: string) => void;
  onCustomToChange: (val: string) => void;
}

const PERIOD_OPTIONS: Array<[LedgerPeriodType, string]> = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['week', '7D'],
  ['month', '30D'],
  ['all', 'All'],
  ['custom', 'Custom']
];

export const PeriodFilterBar: React.FC<PeriodFilterBarProps> = ({
  period,
  customFrom,
  customTo,
  onPeriodChange,
  onCustomFromChange,
  onCustomToChange
}) => {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
      <div className="tabs" style={{ margin: 0 }}>
        {PERIOD_OPTIONS.map(([pKey, pLabel]) => (
          <button
            key={pKey}
            type="button"
            className={period === pKey ? 'on' : ''}
            onClick={() => onPeriodChange(pKey)}
          >
            {pLabel}
          </button>
        ))}
      </div>

      {period === 'custom' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <input
            type="date"
            className="enqu-panel-input"
            style={{ width: 'auto', padding: '5px 8px', fontSize: '12px' }}
            value={customFrom}
            onChange={(e) => onCustomFromChange(e.target.value)}
            title="Start Date (EAT)"
          />
          <span style={{ fontSize: '12px', color: 'var(--mute)' }}>to</span>
          <input
            type="date"
            className="enqu-panel-input"
            style={{ width: 'auto', padding: '5px 8px', fontSize: '12px' }}
            value={customTo}
            onChange={(e) => onCustomToChange(e.target.value)}
            title="End Date (EAT)"
          />
        </div>
      )}
    </div>
  );
};
