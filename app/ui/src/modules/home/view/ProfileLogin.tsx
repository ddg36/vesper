// Profile picker: first run creates the first profile, then log in by name
// (+ password when the profile has one). "Remember me" (default) keeps the
// session for 30 days past its last use; without it, closing the browser ends it.
// FIXEADO: 0 css imports, solo basics vesper - fix blank vite error login.css
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '/ui/components/basics/card/Card.tsx';
import { Checkbox } from '/ui/components/basics/checkbox/Checkbox.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { TypographyH1, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { Stack, Row } from '/ui/components/basics/layout/Layout.tsx';
import { api, ApiError } from '../../../api';
import { errorText, t } from '../../../i18n';

interface Profile { id: number; name: string; has_password: boolean }

const RETRY_MS = 2000;

export function ProfileLogin({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    const load = () => api<Profile[]>('/auth/profiles').then(
      found => { if (!gone) { setProfiles(found); setError(null); } },
      () => { if (!gone) { setError('login.unreachable'); setTimeout(load, RETRY_MS); } },
    );
    load();
    return () => { gone = true; };
  }, []);

  const firstRun = profiles?.length === 0;
  const selected = profiles?.find(p => p.name === name);
  const submit = async (e: Event) => {
    e.preventDefault();
    setError(null);
    try {
      if (firstRun) await api('/auth/profiles', { name, password: password || undefined });
      await api('/auth/login', { name, password: password || undefined, remember });
      onLoggedIn();
    } catch (err) {
      setError(err instanceof ApiError ? err.code : String(err));
    }
  };

  if (!profiles) return error ? (
    <Stack w="fill" h="fill" align="center" justify="center" style={{ minHeight: '100vh' }}>
      <Alert tone="warn" icon="warning">{errorText(error)}</Alert>
    </Stack>
  ) : null;

  return (
    <Stack as="main" w="fill" h="fill" align="center" justify="center" style={{ minHeight: '100vh', overflowY: 'auto' }}>
      <Card style={{ width: '100%', maxWidth: '380px', margin: '24px' }}>
        <CardHeader>
          <CardTitle><TypographyH1>vesper</TypographyH1></CardTitle>
          <CardDescription>{firstRun ? t('login.first_run') : t('login.pick_profile')}</CardDescription>
        </CardHeader>
        <CardContent>
          <Stack as="form" gap={3} onSubmit={submit}>
            {firstRun ? (
              <Input autoFocus placeholder={t('login.name')} value={name} onInput={(e: any) => setName(e.currentTarget.value)} />
            ) : (
              <Row wrap gap={2}>
                {profiles.map(p => (
                  <Button key={p.id} active={p.name === name} onClick={() => setName(p.name)}>{p.name}</Button>
                ))}
              </Row>
            )}
            {(firstRun || selected?.has_password) && (
              <Input type="password" placeholder={firstRun ? t('login.password_optional') : t('login.password')}
                value={password} onInput={(e: any) => setPassword(e.currentTarget.value)} />
            )}
            <Row as="label" gap={2} align="center">
              <Checkbox checked={remember} onCheckedChange={setRemember} />
              <TypographyMuted>{t('login.remember')}</TypographyMuted>
            </Row>
            {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
            <Button type="submit" variant="primary" disabled={!name.trim()}>{firstRun ? t('login.create') : t('login.enter')}</Button>
          </Stack>
        </CardContent>
      </Card>
    </Stack>
  );
}
