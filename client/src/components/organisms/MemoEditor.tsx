import React, { useState, useMemo } from 'react';
import { detectClientTokens, type PIITokenMap } from '@oscar/shared';
import { Button } from '../atoms/Button';
import { Input } from '../atoms/Input';
import { TokenPreviewBadge } from '../molecules/TokenPreviewBadge';

export interface MemoEditorProps {
  onSubmit: (content: string, tokens: PIITokenMap[]) => Promise<unknown> | unknown;
  isLoading?: boolean;
  className?: string;
  placeholder?: string;
}

export const MemoEditor: React.FC<MemoEditorProps> = ({
  onSubmit,
  isLoading = false,
  className = '',
  placeholder = 'Speak or type your memo... Confidential details (emails, phone numbers, keys, financial data) are client-side shielded before transmission.',
}) => {
  const [content, setContent] = useState('');
  const [error, setError] = useState<string | null>(null);

  const { tokens } = useMemo(() => detectClientTokens(content), [content]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) {
      setError('Please enter a memo before submitting.');
      return;
    }
    setError(null);
    try {
      await onSubmit(content, tokens);
      setContent('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to submit memo');
    }
  };

  return (
    <div
      className={`oscar-memo-editor ${className}`.trim()}
      style={{
        backgroundColor: '#ffffff',
        borderRadius: '12px',
        border: '1px solid #e2e8f0',
        padding: '1.25rem',
        boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.875rem',
        transition: 'all 0.2s ease',
        minWidth: 0,
        width: '100%',
        maxWidth: '100%',
        boxSizing: 'border-box',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.5rem',
        }}
      >
        <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 600, color: '#0f172a' }}>
          📝 New Confidential Voice/Text Memo
        </h3>
      </div>

      <form
        onSubmit={handleSubmit}
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '0.75rem',
          width: '100%',
          maxWidth: '100%',
          boxSizing: 'border-box',
        }}
      >
        <Input
          isTextArea
          rows={4}
          placeholder={placeholder}
          value={content}
          onChange={(e) => {
            setContent(e.target.value);
            if (error) setError(null);
          }}
          disabled={isLoading}
          error={error || undefined}
          aria-label="Confidential Memo Input"
          style={{ width: '100%', maxWidth: '100%', boxSizing: 'border-box' }}
        />

        {tokens.length > 0 && (
          <div
            data-testid="memo-token-preview-list"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '0.35rem',
              padding: '0.5rem 0.75rem',
              backgroundColor: '#f8fafc',
              borderRadius: '6px',
              border: '1px solid #e2e8f0',
              minWidth: 0,
              width: '100%',
              boxSizing: 'border-box',
            }}
          >
            <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#64748b' }}>
              Client Privacy Guard Shield Active ({tokens.length} tokens protected):
            </span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.375rem' }}>
              {tokens.map((tok, i) => (
                <TokenPreviewBadge key={`${tok.token}-${i}`} token={tok.token} type={tok.type} />
              ))}
            </div>
          </div>
        )}

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.5rem',
            marginTop: '0.25rem',
            width: '100%',
          }}
        >
          <span style={{ fontSize: '0.75rem', color: '#475569' }}>
            {content.length} characters • AES-256-GCM envelope
          </span>
          <Button type="submit" variant="primary" isLoading={isLoading} disabled={isLoading}>
            Encrypt & Process
          </Button>
        </div>
      </form>
    </div>
  );
};
