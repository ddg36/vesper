// Profile picker: first run creates the first profile, then log in by name
// (+ password when the profile has one).
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { TypographyH1, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api, ApiError } from '../../../api';
import { errorText, t } from '../../../i18n';
import './login.css';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

interface Profile { id: number; name: string; has_password: boolean }

export function ProfileLogin({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api<Profile[]>('/auth/profiles').then(setProfiles, () => setProfiles([])); }, []);

  const firstRun = profiles?.length === 0;
  const selected = profiles?.find(p => p.name === name);
  const submit = async (e: Event) => {
    e.preventDefault();
    setError(null);
    try {
      if (firstRun) await api('/auth/profiles', { name, password: password || undefined });
      await api('/auth/login', { name, password: password || undefined });
      onLoggedIn();
    } catch (err) {
      setError(err instanceof ApiError ? err.code : String(err));
    }
  };

  if (!profiles) return null;
  return (
    <Stack as="main" align="center" justify="center" className="vesper-login">
      <Stack as="form" gap={3} className="vesper-login-form" onSubmit={submit}>
        <TypographyH1>vesper</TypographyH1>
        <TypographyMuted>{firstRun ? t('login.first_run') : t('login.pick_profile')}</TypographyMuted>
        {firstRun ? (
          <Input autoFocus placeholder={t('login.name')} value={name} onInput={(e: any) => setName(e.currentTarget.value)} />
        ) : (
          <Row wrap>
            {profiles.map(p => (
              <Button key={p.id} active={p.name === name} onClick={() => setName(p.name)}>{p.name}</Button>
            ))}
          </Row>
        )}
        {(firstRun || selected?.has_password) && (
          <Input type="password" placeholder={firstRun ? t('login.password_optional') : t('login.password')}
            value={password} onInput={(e: any) => setPassword(e.currentTarget.value)} />
        )}
        {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
        <Button type="submit" variant="primary" disabled={!name.trim()}>{firstRun ? t('login.create') : t('login.enter')}</Button>
      </Stack>
    </Stack>
  );
}
