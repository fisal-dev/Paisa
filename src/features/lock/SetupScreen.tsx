import { useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Link2,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { BrandMark, Button, Card } from '@/components/ui';
import { SyncBadge } from '@/features/sync/SyncBadge';
import { api, ApiError, type ApiCredentials } from '@/lib/api';
import { getActiveDataKey } from '@/lib/db';
import { enterDemo } from '@/lib/demo';
import { setupEncryptedDevice } from './authFlow';
import {
  isPlatformBiometricAvailable,
  PrfUnsupportedError,
  registerBiometricPrf,
} from './biometric';
import { PinPad } from './PinPad';

export interface SetupScreenProps {
  onSetupComplete: () => void;
}

type SetupStep = 'credentials' | 'pin-create' | 'pin-confirm' | 'biometric-offer';

function triggerShakeVibration(): void {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate([40, 30, 40]);
    } catch {
      // Ignore unsupported vibration environments
    }
  }
}

export function SetupScreen({ onSetupComplete }: SetupScreenProps) {
  const [step, setStep] = useState<SetupStep>('credentials');
  const [stepDir, setStepDir] = useState<'forward' | 'back'>('forward');
  const [apiUrl, setApiUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);

  const [testing, setTesting] = useState(false);
  const [credError, setCredError] = useState<string | null>(null);
  const [verifiedCreds, setVerifiedCreds] = useState<ApiCredentials | null>(null);
  const [verifiedWeakKey, setVerifiedWeakKey] = useState(false);

  const [firstPin, setFirstPin] = useState('');
  const [pinDraft, setPinDraft] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [shaking, setShaking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [enablingBiometric, setEnablingBiometric] = useState(false);
  const [biometricError, setBiometricError] = useState<string | null>(null);

  const goToStep = (next: SetupStep, dir: 'forward' | 'back') => {
    setStepDir(dir);
    setStep(next);
  };

  const triggerPinShake = (message: string) => {
    setPinError(message);
    setShaking(true);
    triggerShakeVibration();
    window.setTimeout(() => {
      setShaking(false);
      setPinDraft('');
    }, 450);
  };

  const handleTestConnection = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCredError(null);

    const trimmedUrl = apiUrl.trim();
    const trimmedKey = apiKey.trim();

    if (!trimmedUrl) {
      setCredError('Enter your deployed Apps Script Web App URL.');
      return;
    }

    try {
      const parsedUrl = new URL(trimmedUrl);
      if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
        setCredError('API URL must start with https://');
        return;
      }
    } catch {
      setCredError('Enter a valid URL (for example https://script.google.com/macros/s/.../exec).');
      return;
    }

    if (!trimmedKey) {
      setCredError('Enter your 32-character secret key.');
      return;
    }

    setTesting(true);
    try {
      const candidate: ApiCredentials = { apiUrl: trimmedUrl, apiKey: trimmedKey };
      const res = await api.verifyKey(candidate);
      setVerifiedCreds(candidate);
      setVerifiedWeakKey(Boolean(res.data.weakKey));
      setPinDraft('');
      setFirstPin('');
      setPinError(null);
      goToStep('pin-create', 'forward');
    } catch (err) {
      if (err instanceof ApiError) {
        setCredError(err.message);
      } else {
        setCredError('Could not connect to Apps Script. Check the URL and secret key.');
      }
    } finally {
      setTesting(false);
    }
  };

  const handleFirstPinComplete = (pin: string) => {
    setFirstPin(pin);
    setPinError(null);
    window.setTimeout(() => {
      setPinDraft('');
      goToStep('pin-confirm', 'forward');
    }, 140);
  };

  const handleConfirmPinComplete = async (pin: string) => {
    if (pin !== firstPin) {
      triggerPinShake("PINs didn't match. Re-enter your 4-digit PIN.");
      return;
    }

    if (!verifiedCreds) {
      goToStep('credentials', 'back');
      return;
    }

    setSaving(true);
    try {
      await setupEncryptedDevice(verifiedCreds, pin, verifiedWeakKey);
      // Never block setup UI on a network pull; SyncContext runs one sync on unlock.
      const canBiometric = await isPlatformBiometricAvailable();
      if (canBiometric) {
        setBiometricError(null);
        goToStep('biometric-offer', 'forward');
      } else {
        onSetupComplete();
      }
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : 'Could not register this device. Check your connection and try again.';
      triggerPinShake(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleEnableBiometric = async () => {
    if (enablingBiometric) return;
    setEnablingBiometric(true);
    setBiometricError(null);
    try {
      await registerBiometricPrf(getActiveDataKey());
      onSetupComplete();
    } catch (err) {
      const msg =
        err instanceof PrfUnsupportedError
          ? err.message
          : err instanceof DOMException && err.name === 'NotAllowedError'
            ? 'Fingerprint setup was cancelled. You can enable it anytime in Settings.'
            : 'Could not enable fingerprint right now. You can turn it on later in Settings.';
      setBiometricError(msg);
    } finally {
      setEnablingBiometric(false);
    }
  };

  return (
    <div className="min-h-[100dvh] w-full bg-canvas">
      <div
        className="paisa-full mx-auto flex min-h-[100dvh] w-full max-w-[480px] flex-col justify-between bg-app px-5 sm:border-x sm:border-border-subtle"
        style={{
          boxShadow: 'var(--shadow-shell)',
          paddingTop: 'calc(1rem + var(--safe-top))',
          paddingBottom: 'calc(1.5rem + var(--safe-bottom))',
        }}
      >
        {/* Top Status Row */}
        <div className="flex items-center justify-end pb-2">
          <SyncBadge />
        </div>

        {/* Brand Header */}
        <div className="flex flex-col items-center text-center">
          <BrandMark size={56} className="rounded-2xl shadow-md" />
          <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-ink-primary">
            Set up Paisa
          </h1>
          <p className="mt-1 text-xs font-medium text-ink-muted">
            {step === 'credentials'
              ? 'Step 1 of 2 · Connect your private Google Sheet'
              : step === 'pin-create'
                ? 'Step 2 of 2 · Create a 4-digit device PIN'
                : step === 'pin-confirm'
                  ? 'Step 2 of 2 · Confirm your 4-digit PIN'
                  : 'Optional · Faster unlock on this device'}
          </p>

          {/* Step progress bar */}
          <div className="mt-4 flex w-32 items-center gap-2">
            <span className="h-1.5 flex-1 rounded-full bg-brand" />
            <span
              className={
                step === 'credentials'
                  ? 'h-1.5 flex-1 rounded-full bg-border-subtle'
                  : 'h-1.5 flex-1 rounded-full bg-brand'
              }
            />
          </div>
        </div>

        {/* Main Step Area */}
        <div
          key={step}
          className={`my-6 flex-1 flex flex-col justify-center ${
            stepDir === 'forward' ? 'paisa-step-forward' : 'paisa-step-back'
          }`}
        >
          {step === 'credentials' ? (
            <>
              <Card className="p-5">
                <form onSubmit={(e) => void handleTestConnection(e)} className="flex flex-col gap-4">
                  <div>
                    <label
                      htmlFor="setup-api-url"
                      className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-ink-secondary"
                    >
                      <Link2 className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                      Apps Script Web App URL
                    </label>
                    <input
                      id="setup-api-url"
                      type="url"
                      inputMode="url"
                      autoComplete="off"
                      spellCheck={false}
                      required
                      placeholder="https://script.google.com/macros/s/.../exec"
                      value={apiUrl}
                      onChange={(e) => {
                        setApiUrl(e.target.value);
                        if (credError) setCredError(null);
                      }}
                      disabled={testing}
                      className="h-11 w-full rounded-xl border border-border-subtle bg-app px-3.5 text-base sm:text-sm text-ink-primary placeholder:text-ink-muted/70 focus:border-brand focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="setup-api-key"
                      className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-ink-secondary"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                      Secret Key
                    </label>
                    <div className="relative">
                      <input
                        id="setup-api-key"
                        type={showKey ? 'text' : 'password'}
                        autoComplete="off"
                        spellCheck={false}
                        required
                        placeholder="Paste your 32-character secret key"
                        value={apiKey}
                        onChange={(e) => {
                          setApiKey(e.target.value);
                          if (credError) setCredError(null);
                        }}
                        disabled={testing}
                        className="h-11 w-full rounded-xl border border-border-subtle bg-app pl-3.5 pr-12 font-mono text-base sm:text-sm text-ink-primary placeholder:font-sans placeholder:text-ink-muted/70 focus:border-brand focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowKey((s) => !s)}
                        aria-label={showKey ? 'Hide secret key' : 'Show secret key'}
                        className="absolute right-0 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-muted hover:text-ink-primary cursor-pointer"
                      >
                        {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  {credError ? (
                    <div
                      role="alert"
                      className="rounded-xl border border-expense/25 bg-expense-soft px-3.5 py-2.5 text-xs font-semibold text-expense"
                    >
                      {credError}
                    </div>
                  ) : null}

                  <Button type="submit" size="lg" disabled={testing} className="mt-1 w-full">
                    {testing ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>Testing connection…</span>
                    </>
                  ) : (
                    <span>Test & Continue</span>
                  )}
                </Button>
              </form>
            </Card>
            <div className="mt-6 text-center">
              <Button variant="secondary" size="lg" onClick={enterDemo} className="w-full">
                Try the demo
              </Button>
              <p className="mt-2 text-xs text-ink-muted">
                Look around with sample numbers. No sign-up needed.
              </p>
            </div>
            </>
          ) : step === 'biometric-offer' ? (
            <Card className="flex flex-col items-center p-6 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-soft text-brand">
                <Fingerprint className="h-7 w-7" aria-hidden="true" />
              </div>
              <h2 className="mt-4 text-base font-bold text-ink-primary">
                Also unlock with fingerprint?
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                Use your device&apos;s fingerprint or face sensor for quick unlock. Your 4-digit PIN
                always remains available as a fallback, and nothing biometric leaves this device.
              </p>

              {biometricError ? (
                <p
                  role="alert"
                  className="mt-3 w-full rounded-xl border border-warning/30 bg-warning-soft px-3 py-2 text-xs font-semibold text-warning"
                >
                  {biometricError}
                </p>
              ) : null}

              <div className="mt-5 flex w-full flex-col gap-2.5">
                <Button
                  type="button"
                  size="lg"
                  disabled={enablingBiometric}
                  onClick={() => void handleEnableBiometric()}
                  className="w-full"
                >
                  {enablingBiometric ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Setting up…</span>
                    </>
                  ) : (
                    <>
                      <Fingerprint className="h-4 w-4" aria-hidden="true" />
                      <span>Enable</span>
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  disabled={enablingBiometric}
                  onClick={onSetupComplete}
                  className="w-full"
                >
                  Not now
                </Button>
              </div>
            </Card>
          ) : (
            <div className="flex flex-col items-center">
              <div className="mb-4 inline-flex items-center gap-1.5 rounded-full bg-income-soft px-3 py-1 text-xs font-semibold text-income">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sheet connection verified</span>
              </div>

              <h2 className="text-base font-bold text-ink-primary">
                {step === 'pin-create' ? 'Create a 4-digit PIN' : 'Confirm your PIN'}
              </h2>
              <p className="mt-1 mb-4 text-xs text-ink-muted">
                {step === 'pin-create'
                  ? 'Required each time you open Paisa'
                  : 'Re-enter the same 4 digits to finish setup'}
              </p>

              <PinPad
                value={pinDraft}
                onChange={(next) => {
                  setPinDraft(next);
                  if (pinError) setPinError(null);
                }}
                onComplete={
                  step === 'pin-create'
                    ? handleFirstPinComplete
                    : (pin) => void handleConfirmPinComplete(pin)
                }
                disabled={saving || shaking}
                shaking={shaking}
                error={pinError}
                helper={saving ? 'Securing PIN…' : null}
                leftAction={
                  <button
                    type="button"
                    onClick={() => {
                      setPinDraft('');
                      setPinError(null);
                      if (step === 'pin-confirm') {
                        setFirstPin('');
                        goToStep('pin-create', 'back');
                      } else {
                        goToStep('credentials', 'back');
                      }
                    }}
                    disabled={saving}
                    aria-label="Go back"
                    className="flex h-12 w-12 items-center justify-center rounded-xl text-ink-secondary hover:bg-surface-muted hover:text-ink-primary cursor-pointer"
                  >
                    <ArrowLeft className="h-5 w-5" aria-hidden="true" />
                  </button>
                }
              />
            </div>
          )}
        </div>

        {/* Privacy Footnote */}
        <div className="flex items-center justify-center gap-1.5 text-center text-[11px] text-ink-muted">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden="true" />
          <span>Stored locally on this device only — never bundled in code.</span>
        </div>
      </div>
    </div>
  );
}

export default SetupScreen;
