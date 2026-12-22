import { useState } from 'react';
import { avatarInitial, avatarUrl } from '../shared/avatar';
import { t } from '../shared/i18n';

/**
 * A person's avatar (GitHub#155); the first letter when there is none or it does not load.
 * `bot`: a GitHub App (its picture has another address). `label`: set where the avatar stands alone,
 * without the name next to it (GitHub#903) — the hover text, and what a screen reader says.
 */
export function Avatar({ login, size = 16, bot = false, label }: { login: string | null; size?: number; bot?: boolean; label?: string }) {
  const src = login ? avatarUrl(login, size, bot) : null;
  // the address that failed, not "failed": another person in the same place gets their own try
  const [failed, setFailed] = useState<string | null>(null);
  const style = { width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.55)) };
  const title = label ?? login ?? t('已删除的账号');
  if (!src || failed === src) {
    return (
      <span className="avatar initial" style={style} data-testid="avatar" data-login={login ?? ''} data-fallback="yes" title={title} {...(label !== undefined ? { role: 'img', 'aria-label': label } : {})}>
        {avatarInitial(login)}
      </span>
    );
  }
  return (
    <img
      className="avatar"
      style={style}
      src={src}
      alt={label ?? ''}
      title={title}
      data-testid="avatar"
      data-login={login}
      data-fallback="no"
      onError={() => setFailed(src)}
    />
  );
}

/** A login with its avatar in front. */
export function Person({ login, size = 16, bot = false }: { login: string | null; size?: number; bot?: boolean }) {
  return (
    <span className="person">
      <Avatar login={login} size={size} bot={bot} />
      {login ?? t('（已删除的账号）')}
    </span>
  );
}
