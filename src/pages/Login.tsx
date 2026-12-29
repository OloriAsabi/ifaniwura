import { useState, type FormEvent } from 'react';
import { supabase } from '../supabase';
import { friendlyError } from '../format';
import { BRAND } from '../brand';
const logo = BRAND.logo;

export default function Login() {
  const [email, setEmail] = useState(BRAND.demoEmail);
  const [password, setPassword] = useState(BRAND.demoPassword);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ text: '', bad: false });

  const signIn = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setMsg({ text: '', bad: false });
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) setMsg({ text: friendlyError(error), bad: true });
  };

  const reset = async () => {
    if (!email.trim()) { setMsg({ text: 'Type your email first, then tap “Forgot password”.', bad: true }); return; }
    setBusy(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: location.origin });
    setBusy(false);
    setMsg(error ? { text: friendlyError(error), bad: true } : { text: 'Check your email for a link to set a new password.', bad: false });
  };

  return (
    <div className="login">
      <form className="card narrow" onSubmit={signIn}>
        <img className="login-logo" src={logo} alt={BRAND.company} width="110" height="123" />
        <h1>Inventory</h1>
        <p className="muted">Sign in to record and check stock.</p>
        {BRAND.demo && <p className="privacy">This is a demo with made-up sample data. The sign-in details are filled in: just tap Sign in. Changes may be reset at any time.</p>}
        <label>Email<input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {msg.text && <p className={msg.bad ? 'error' : 'ok'}>{msg.text}</p>}
        <button disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <button type="button" className="link" onClick={reset} disabled={busy}>Forgot password</button>
        <p className="muted small">New staff: open the invite email from the owner to set your password.</p>
      </form>
    </div>
  );
}

export function SetPassword({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 8) { setErr('Use at least 8 characters.'); return; }
    setBusy(true); setErr('');
    const { data, error } = await supabase.auth.updateUser({ password });
    if (!error && data.user && name.trim()) {
      await supabase.from('profiles').update({ full_name: name.trim() }).eq('id', data.user.id);
    }
    setBusy(false);
    if (error) setErr(friendlyError(error)); else onDone();
  };

  return (
    <div className="login">
      <form className="card narrow" onSubmit={save}>
        <img className="login-logo" src={logo} alt={BRAND.company} width="110" height="123" />
        <h1>Set your password</h1>
        <label>Your name (shown on what you record)<input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
        <label>New password<input type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {err && <p className="error">{err}</p>}
        <button disabled={busy}>{busy ? 'Saving…' : 'Save and continue'}</button>
      </form>
    </div>
  );
}
