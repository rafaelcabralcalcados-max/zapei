import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  CreditCard,
  Download,
  Eye,
  EyeOff,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Phone,
  RefreshCw,
  Shield,
  ShieldCheck,
  Smartphone,
  User as UserIcon,
  X,
} from 'lucide-react';
import type { ConfirmationResult, User } from 'firebase/auth';
import {
  checkCpfRegistered,
  clearPhoneRecaptcha,
  CpfAuthError,
  fetchOwnedCpfRegistration,
  firebaseConfig,
  formatUserFacingFirestoreError,
  registerAccountWithCpf,
  sendCpfPasswordReset,
  sendWhatsAppStyleSmsCode,
  signInSupportAdminWithGoogle,
  signInSupportAdminWithPassword,
  signInWithCpfAndPassword,
  signOutFirebase,
  verifyWhatsAppStyleSmsCode,
} from '../lib/firebase';
import {
  cleanCpfDigits,
  formatCpfMask,
  getOrCreateLocalDeviceInfo,
  isValidCpf,
  isVirtualLinePrefix,
} from '../lib/cpfAndDeviceUtils';
import {
  compressAvatarImageHD,
  formatPhoneDisplay,
} from '../lib/phoneUtils';
import { DEFAULT_STATUS_MESSAGE, sanitizeStatusMessage } from '../lib/presenceUtils';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { ChatFiLogo } from './ChatFiLogo';
import { TermsAndPermissionsModal } from './TermsAndPermissionsModal';

interface CountryOption {
  code: string;
  name: string;
  dial: string;
}

const COUNTRIES: CountryOption[] = [
  { code: 'BR', name: 'Brasil', dial: '55' },
  { code: 'PT', name: 'Portugal', dial: '351' },
  { code: 'US', name: 'Estados Unidos', dial: '1' },
  { code: 'AR', name: 'Argentina', dial: '54' },
  { code: 'PY', name: 'Paraguai', dial: '595' },
  { code: 'UY', name: 'Uruguai', dial: '598' },
  { code: 'CL', name: 'Chile', dial: '56' },
  { code: 'CO', name: 'Colômbia', dial: '57' },
  { code: 'MX', name: 'México', dial: '52' },
  { code: 'ES', name: 'Espanha', dial: '34' },
];

type GateStep = 'welcome' | 'phone' | 'otp' | 'cpf' | 'admin' | 'profile';
type CpfSubMode = 'login' | 'register';

interface PhoneOnboardingModalProps {
  mode: 'gate' | 'edit';
  authUser: User | null;
  initialName?: string;
  initialPhone?: string;
  initialStatus?: string;
  initialAvatarUrl?: string;
  onSaveProfile: (
    name: string,
    phone: string,
    statusMessage: string,
    avatarUrl?: string,
    meta?: {
      virtualLine?: string;
      authMethod?: 'phone' | 'cpf';
      cpfHash?: string;
      cpfVerified?: boolean;
    }
  ) => Promise<void>;
  onClose?: () => void;
}

function normalizeLocalDigitsForDial(dial: string, raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (dial === '55') {
    // Strip duplicated country code if user pasted +55... or 55...
    if (digits.length >= 12 && digits.startsWith('55')) {
      digits = digits.slice(2);
    }
    // Strip Brazilian trunk prefix '0' before DDD (e.g. 011 99999-9999 -> 11 99999-9999)
    if (digits.length >= 11 && digits.startsWith('0')) {
      digits = digits.slice(1);
    }
    return digits.slice(0, 11);
  }
  return digits.slice(0, 13);
}

function formatLocalNumberInput(dial: string, raw: string): string {
  const digits = normalizeLocalDigitsForDial(dial, raw);
  if (dial === '55') {
    if (digits.length <= 2) return digits;
    if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
    if (digits.length <= 10) {
      return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
    }
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7, 11)}`;
  }
  return digits;
}

function parseFirebasePhoneError(err: unknown): {
  message: string;
  needsConsoleSetup: boolean;
  suggestVisibleRecaptcha?: boolean;
  code?: string;
} {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const currentHost =
    typeof window !== 'undefined' && window.location?.hostname
      ? window.location.hostname
      : '';

  if (code === 'auth/operation-not-allowed') {
    const rawMsg = err instanceof Error ? err.message.toLowerCase() : '';
    if (rawMsg.includes('region')) {
      return {
        code,
        needsConsoleSetup: true,
        message:
          'O envio de SMS para o Brasil (+55) ainda não foi liberado na Política de Região de SMS do Firebase.',
      };
    }
    return {
      code,
      needsConsoleSetup: true,
      message:
        'O Firebase bloqueou o envio de SMS real neste número. No plano gratuito (Spark), cadastre este número em "Números de telefone para teste" ou ative o plano Blaze e libere o Brasil (+55) na Política de região de SMS.',
    };
  }
  if (code === 'auth/billing-not-enabled') {
    return {
      code,
      needsConsoleSetup: true,
      message:
        'O envio de SMS real exige o plano Blaze no Firebase, ou você pode cadastrar Números de Telefone para Teste gratuitamente no Console do Firebase.',
    };
  }
  if (code === 'auth/unauthorized-domain') {
    return {
      code,
      needsConsoleSetup: true,
      message: currentHost
        ? `O domínio "${currentHost}" ainda não está autorizado em Authentication > Settings > Authorized domains no Firebase Console.`
        : 'Este domínio ainda não está autorizado em Authentication > Settings > Authorized domains no Firebase Console.',
    };
  }
  if (
    code === 'auth/invalid-app-credential' ||
    code === 'auth/missing-client-identifier' ||
    code === 'auth/app-not-authorized'
  ) {
    return {
      code,
      needsConsoleSetup: true,
      suggestVisibleRecaptcha: true,
      message: currentHost
        ? `O Firebase não validou a credencial deste domínio ("${currentHost}"). Tente a verificação manual (reCAPTCHA) abaixo ou confirme se o domínio está em Authorized domains no Firebase Console.`
        : 'O Firebase não validou a verificação reCAPTCHA neste navegador. Tente novamente com a verificação manual (reCAPTCHA) abaixo.',
    };
  }
  if (code === 'auth/invalid-phone-number') {
    return {
      code,
      needsConsoleSetup: false,
      message:
        'Número de telefone inválido. Use DDD + 9 dígitos sem o zero na frente (ex: 11 99999-9999).',
    };
  }
  if (code === 'auth/invalid-verification-code') {
    return {
      code,
      needsConsoleSetup: false,
      message: 'Código SMS incorreto. Confira os 6 dígitos enviados e tente novamente.',
    };
  }
  if (code === 'auth/code-expired') {
    return {
      code,
      needsConsoleSetup: false,
      message: 'O código SMS expirou. Toque em "Reenviar SMS" para receber um novo código.',
    };
  }
  if (code === 'auth/too-many-requests') {
    return {
      code,
      needsConsoleSetup: false,
      message:
        'Muitas tentativas de SMS seguidas neste número ou aparelho. Aguarde alguns minutos ou entre agora usando CPF (sem SMS).',
    };
  }
  if (code === 'auth/captcha-check-failed') {
    return {
      code,
      needsConsoleSetup: false,
      suggestVisibleRecaptcha: true,
      message:
        'A verificação de segurança automática não foi concluída. Toque em "Tentar com verificação manual (reCAPTCHA)" abaixo.',
    };
  }
  if (code === 'auth/network-request-failed') {
    return {
      code,
      needsConsoleSetup: false,
      message: 'Sem conexão com a internet. Verifique seu sinal e tente novamente.',
    };
  }
  if (code === 'auth/quota-exceeded') {
    return {
      code,
      needsConsoleSetup: true,
      message:
        'O limite diário de envio de SMS do Firebase foi atingido temporariamente. Tente mais tarde ou entre com CPF (sem SMS).',
    };
  }
  if (code === 'auth/internal-error') {
    return {
      code,
      needsConsoleSetup: true,
      suggestVisibleRecaptcha: true,
      message:
        'O serviço de SMS do Firebase retornou erro interno. Tente com a verificação manual (reCAPTCHA) ou verifique no Firebase Console se o provedor Telefone, o domínio e a região Brasil (+55) estão liberados.',
    };
  }
  const rawMessage = err instanceof Error ? err.message : '';
  if (rawMessage.toLowerCase().includes('recaptcha')) {
    return {
      code,
      needsConsoleSetup: false,
      suggestVisibleRecaptcha: true,
      message:
        'A verificação de segurança precisou ser reiniciada. Tente com a verificação manual (reCAPTCHA) abaixo.',
    };
  }
  return {
    code,
    needsConsoleSetup: false,
    message:
      rawMessage ||
      'Não foi possível concluir a verificação por SMS. Tente novamente.',
  };
}

export const PhoneOnboardingModal: React.FC<PhoneOnboardingModalProps> = ({
  mode,
  authUser,
  initialName = '',
  initialPhone = '',
  initialStatus = 'Disponível no ChatFi',
  initialAvatarUrl = '',
  onSaveProfile,
  onClose,
}) => {
  const [step, setStep] = useState<GateStep>(authUser ? 'profile' : 'welcome');
  const [selectedCountry, setSelectedCountry] = useState<CountryOption>(COUNTRIES[0]);
  const [dialCode, setDialCode] = useState('55');
  const [localPhone, setLocalPhone] = useState(
    initialPhone ? formatLocalNumberInput('55', initialPhone) : ''
  );
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const [policyPreviewTab, setPolicyPreviewTab] = useState<'terms' | 'privacy' | null>(null);

  // OTP 6-digit state
  const [confirmationResult, setConfirmationResult] =
    useState<ConfirmationResult | null>(null);
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [resendSeconds, setResendSeconds] = useState(0);
  const [useVisibleRecaptcha, setUseVisibleRecaptcha] = useState(false);
  const [showSmsHelp, setShowSmsHelp] = useState(false);
  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);

  // Profile setup state (WhatsApp Step 4 & Edit mode)
  const [name, setName] = useState(initialName || authUser?.displayName || '');
  const [statusMessage, setStatusMessage] = useState(() => sanitizeStatusMessage(initialStatus));
  const [avatarUrl, setAvatarUrl] = useState(initialAvatarUrl);
  const [editPhone, setEditPhone] = useState(initialPhone);

  // Unified CPF + Recovery Email Auth state
  const [cpfSubMode, setCpfSubMode] = useState<CpfSubMode>('login');
  const [cpfName, setCpfName] = useState('');
  const [cpfInput, setCpfInput] = useState('');
  const [cpfEmail, setCpfEmail] = useState('');
  const [cpfPassword, setCpfPassword] = useState('');
  const [showCpfPassword, setShowCpfPassword] = useState(false);
  const [cpfResetNotice, setCpfResetNotice] = useState('');
  const [cpfResetBusy, setCpfResetBusy] = useState(false);
  const [cpfLookupStatus, setCpfLookupStatus] = useState<
    'idle' | 'checking' | 'existing' | 'new'
  >('idle');
  const cpfAuthInFlightRef = useRef(false);
  const lastCheckedCpfRef = useRef<string>('');

  // Administrative SUPORTE-CHATFI / CFI-6178-2601 Access state
  const [adminIdentifier, setAdminIdentifier] = useState('SUPORTE-CHATFI');
  const [adminPassword, setAdminPassword] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);

  const [busy, setBusy] = useState(false);
  const [errorInfo, setErrorInfo] = useState<{
    message: string;
    needsConsoleSetup: boolean;
    code?: string;
  } | null>(null);

  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Sync step automatically when Firebase Auth state transitions after SMS confirmation
  useEffect(() => {
    if (mode !== 'gate') return;
    if (authUser && !cpfAuthInFlightRef.current) {
      if (authUser.phoneNumber) {
        setStep('profile');
        setEditPhone(formatPhoneDisplay(authUser.phoneNumber));
      } else if (step !== 'cpf' && step !== 'admin') {
        setStep('profile');
      }
    }
  }, [authUser, mode, step]);

  // Countdown timer for "Reenviar SMS"
  useEffect(() => {
    if (resendSeconds <= 0) return undefined;
    const id = window.setInterval(() => {
      setResendSeconds((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [resendSeconds]);

  useEffect(() => {
    return () => {
      clearPhoneRecaptcha();
    };
  }, []);

  const cleanDial = dialCode.replace(/\D/g, '') || '55';
  const cleanLocalDigits = normalizeLocalDigitsForDial(cleanDial, localPhone);
  const e164Phone = `+${cleanDial}${cleanLocalDigits}`;
  const formattedFullPhone = `+${cleanDial} ${formatLocalNumberInput(cleanDial, cleanLocalDigits)}`;

  const firebaseProvidersUrl = `https://console.firebase.google.com/project/${
    firebaseConfig.projectId || '_'
  }/authentication/providers`;

  const handleCountryChange = (code: string) => {
    const found = COUNTRIES.find((c) => c.code === code) || COUNTRIES[0];
    setSelectedCountry(found);
    setDialCode(found.dial);
    setLocalPhone((prev) => formatLocalNumberInput(found.dial, prev));
  };

  const handleDialInput = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 4);
    setDialCode(digits);
    const matched = COUNTRIES.find((c) => c.dial === digits);
    if (matched) setSelectedCountry(matched);
  };

  const handleRequestConfirmDialog = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorInfo(null);
    if (cleanDial === '55') {
      if (cleanLocalDigits.length < 11) {
        setErrorInfo({
          message:
            cleanLocalDigits.length === 10
              ? 'No Brasil, informe o celular com DDD + o dígito 9 na frente (11 dígitos, ex: 11 99999-9999) para receber SMS.'
              : 'Digite seu celular completo com DDD e 9 dígitos (ex: 11 99999-9999), sem colocar 0 antes do DDD.',
          needsConsoleSetup: false,
        });
        return;
      }
      if (cleanLocalDigits[2] !== '9') {
        setErrorInfo({
          message:
            'Celulares no Brasil precisam começar com 9 após o DDD (ex: 11 99999-9999) para receber SMS.',
          needsConsoleSetup: false,
        });
        return;
      }
    } else if (cleanLocalDigits.length < 8) {
      setErrorInfo({
        message: 'Digite seu número de telefone completo com código de área.',
        needsConsoleSetup: false,
      });
      return;
    }
    setShowConfirmDialog(true);
  };

  const handleSendRealSms = async (forceVisibleRecaptcha?: boolean) => {
    if (busy) return;
    const shouldUseVisible = forceVisibleRecaptcha ?? useVisibleRecaptcha;
    if (forceVisibleRecaptcha !== undefined) {
      setUseVisibleRecaptcha(forceVisibleRecaptcha);
    }
    setShowConfirmDialog(false);
    setErrorInfo(null);
    setBusy(true);
    try {
      if (shouldUseVisible) {
        await new Promise<void>((resolve) => {
          window.requestAnimationFrame(() => resolve());
        });
      }
      const containerId = shouldUseVisible
        ? 'zapei-recaptcha-visible-container'
        : 'zapei-recaptcha-container';
      const confirmation = await sendWhatsAppStyleSmsCode(e164Phone, containerId, {
        recaptchaSize: shouldUseVisible ? 'normal' : 'invisible',
      });
      setConfirmationResult(confirmation);
      setOtpDigits(['', '', '', '', '', '']);
      setResendSeconds(60);
      setShowSmsHelp(false);
      setStep('otp');
      window.setTimeout(() => otpRefs.current[0]?.focus(), 120);
    } catch (err) {
      const parsed = parseFirebasePhoneError(err);
      setErrorInfo(parsed);
      if (parsed.suggestVisibleRecaptcha) {
        setUseVisibleRecaptcha(true);
      }
    } finally {
      setBusy(false);
    }
  };

  const submitOtpCode = async (code: string) => {
    if (!confirmationResult || code.length !== 6 || busy) return;
    setErrorInfo(null);
    setBusy(true);
    try {
      await verifyWhatsAppStyleSmsCode(confirmationResult, code);
      // onAuthStateChanged in App.tsx will load existing profile or move to step === 'profile'
    } catch (err) {
      setErrorInfo(parseFirebasePhoneError(err));
      setOtpDigits(['', '', '', '', '', '']);
      window.setTimeout(() => otpRefs.current[0]?.focus(), 80);
    } finally {
      setBusy(false);
    }
  };

  const handleOtpDigitChange = (index: number, value: string) => {
    const onlyDigits = value.replace(/\D/g, '');
    if (onlyDigits.length > 1) {
      // Handle full 6-digit paste
      const pasted = onlyDigits.slice(0, 6).split('');
      const next = ['', '', '', '', '', ''];
      pasted.forEach((d, i) => {
        next[i] = d;
      });
      setOtpDigits(next);
      const focusIdx = Math.min(5, pasted.length);
      otpRefs.current[focusIdx]?.focus();
      if (pasted.length === 6) {
        void submitOtpCode(next.join(''));
      }
      return;
    }

    const next = [...otpDigits];
    next[index] = onlyDigits;
    setOtpDigits(next);

    if (onlyDigits && index < 5) {
      otpRefs.current[index + 1]?.focus();
    }

    const joined = next.join('');
    if (joined.length === 6) {
      void submitOtpCode(joined);
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
    }
  };

  const handleAvatarSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const hdAvatar = await compressAvatarImageHD(file, 440000);
      setAvatarUrl(hdAvatar);
    } catch {
      setErrorInfo({
        message: 'Não foi possível processar a foto selecionada.',
        needsConsoleSetup: false,
      });
    }
  };

  const handleSaveProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorInfo(null);
    if (name.trim().length < 2) {
      setErrorInfo({
        message: 'Digite seu nome para que seus contatos identifiquem você.',
        needsConsoleSetup: false,
      });
      return;
    }
    const rawEditPhone = editPhone || initialPhone;
    const isVirtualLineEdit = isVirtualLinePrefix(rawEditPhone);
    let verifiedPhone =
      mode === 'edit'
        ? isVirtualLineEdit
          ? rawEditPhone.trim().toUpperCase()
          : formatPhoneDisplay(rawEditPhone)
        : authUser?.phoneNumber
          ? formatPhoneDisplay(authUser.phoneNumber)
          : isVirtualLineEdit
            ? rawEditPhone.trim().toUpperCase()
            : '';
    let resolvedMeta:
      | {
          virtualLine?: string;
          authMethod?: 'phone' | 'cpf';
          cpfHash?: string;
          cpfVerified?: boolean;
        }
      | undefined;

    setBusy(true);
    try {
      if (mode === 'gate' && !authUser?.phoneNumber && !verifiedPhone && authUser) {
        const owned = await fetchOwnedCpfRegistration(authUser.uid, cpfInput);
        if (owned?.virtualLine) {
          verifiedPhone = owned.virtualLine;
          resolvedMeta = {
            virtualLine: owned.virtualLine,
            authMethod: 'cpf',
            cpfHash: owned.cpfHash,
            cpfVerified: true,
          };
        } else {
          setErrorInfo({
            message:
              'Informe o CPF cadastrado nesta conta para localizar sua Linha Virtual ou toque em "Usar outra conta" abaixo.',
            needsConsoleSetup: false,
          });
          setBusy(false);
          return;
        }
      }

      await onSaveProfile(
        name.trim(),
        verifiedPhone,
        sanitizeStatusMessage(statusMessage) || DEFAULT_STATUS_MESSAGE,
        avatarUrl || undefined,
        resolvedMeta
      );
      onClose?.();
    } catch (err) {
      setErrorInfo({
        message: formatUserFacingFirestoreError(
          err,
          'Erro ao salvar seus dados de perfil. Tente novamente.'
        ),
        needsConsoleSetup: false,
      });
    } finally {
      setBusy(false);
    }
  };

  const cpfDigits = cleanCpfDigits(cpfInput);
  const cpfComplete = cpfDigits.length === 11;
  const cpfValid = cpfComplete && isValidCpf(cpfInput);

  // Automatically detect whether the typed CPF already has an account or is a first-time user
  useEffect(() => {
    if (step !== 'cpf') return undefined;
    if (!cpfValid) {
      setCpfLookupStatus('idle');
      if (!cpfComplete) {
        lastCheckedCpfRef.current = '';
      }
      return undefined;
    }
    if (lastCheckedCpfRef.current === cpfDigits) return undefined;

    let cancelled = false;
    lastCheckedCpfRef.current = cpfDigits;
    setCpfLookupStatus('checking');

    void checkCpfRegistered(cpfInput)
      .then((res) => {
        if (cancelled) return;
        if (res.exists) {
          setCpfLookupStatus('existing');
          setCpfSubMode('login');
        } else {
          setCpfLookupStatus('new');
          setCpfSubMode('register');
        }
      })
      .catch(() => {
        if (!cancelled) setCpfLookupStatus('idle');
      });

    return () => {
      cancelled = true;
    };
  }, [step, cpfDigits, cpfComplete, cpfValid, cpfInput]);

  const handleCpfSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorInfo(null);
    setCpfResetNotice('');

    if (!cpfValid) {
      setErrorInfo({
        message: 'CPF inválido. Confira os 11 dígitos informados.',
        needsConsoleSetup: false,
      });
      return;
    }

    setBusy(true);
    cpfAuthInFlightRef.current = true;
    try {
      if (cpfSubMode === 'register') {
        await registerAccountWithCpf({
          name: cpfName.trim(),
          cpfRaw: cpfInput,
          recoveryEmail: cpfEmail.trim(),
          password: cpfPassword,
          deviceInfo: getOrCreateLocalDeviceInfo(),
        });
      } else {
        const lookup = await checkCpfRegistered(cpfInput);
        if (!lookup.exists) {
          setCpfLookupStatus('new');
          setCpfSubMode('register');
          setCpfResetNotice(
            'CPF ainda não cadastrado! Preencha seu nome e e-mail de recuperação abaixo para criar sua conta e entrar direto neste aparelho.'
          );
          return;
        }
        await signInWithCpfAndPassword(cpfInput, cpfPassword);
      }
    } catch (err) {
      if (err instanceof CpfAuthError && err.code === 'cpf-not-found') {
        setCpfLookupStatus('new');
        setCpfSubMode('register');
        setCpfResetNotice(
          'CPF ainda não cadastrado! Preencha seu nome e e-mail de recuperação abaixo para criar sua conta e entrar direto neste aparelho.'
        );
        return;
      }
      const needsConsole =
        err instanceof CpfAuthError && err.code === 'auth/operation-not-allowed';
      setErrorInfo({
        message:
          err instanceof CpfAuthError
            ? err.message
            : formatUserFacingFirestoreError(
                err,
                'Não foi possível concluir o acesso por CPF. Tente novamente.'
              ),
        needsConsoleSetup: needsConsole,
        code: err instanceof CpfAuthError ? err.code : undefined,
      });
    } finally {
      cpfAuthInFlightRef.current = false;
      setBusy(false);
    }
  };

  const handleAdminPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorInfo(null);
    setBusy(true);
    cpfAuthInFlightRef.current = true;
    try {
      await signInSupportAdminWithPassword(adminIdentifier, adminPassword);
    } catch (err) {
      setErrorInfo({
        message:
          err instanceof CpfAuthError
            ? err.message
            : formatUserFacingFirestoreError(
                err,
                'Não foi possível autenticar o acesso administrativo.'
              ),
        needsConsoleSetup: false,
      });
    } finally {
      cpfAuthInFlightRef.current = false;
      setBusy(false);
    }
  };

  const handleAdminGoogleSubmit = async () => {
    setErrorInfo(null);
    setBusy(true);
    cpfAuthInFlightRef.current = true;
    try {
      await signInSupportAdminWithGoogle();
    } catch (err) {
      setErrorInfo({
        message:
          err instanceof CpfAuthError
            ? err.message
            : formatUserFacingFirestoreError(
                err,
                'Não foi possível entrar com a conta Google administrativa.'
              ),
        needsConsoleSetup: false,
      });
    } finally {
      cpfAuthInFlightRef.current = false;
      setBusy(false);
    }
  };

  const handleCpfForgotPassword = async () => {
    setErrorInfo(null);
    setCpfResetNotice('');
    if (!cpfValid) {
      setErrorInfo({
        message: 'Digite um CPF válido acima antes de tocar em "Esqueci minha senha".',
        needsConsoleSetup: false,
      });
      return;
    }
    setCpfResetBusy(true);
    try {
      const { maskedEmail } = await sendCpfPasswordReset(cpfInput);
      setCpfResetNotice(
        `Link de redefinição enviado para ${maskedEmail}. Verifique sua caixa de entrada e spam.`
      );
    } catch (err) {
      setErrorInfo({
        message:
          err instanceof Error
            ? err.message
            : 'Não foi possível enviar o link de redefinição agora.',
        needsConsoleSetup: false,
      });
    } finally {
      setCpfResetBusy(false);
    }
  };

  // --- EDIT MODAL INSIDE SETTINGS ---
  if (mode === 'edit') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-4 backdrop-blur-sm">
        <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xl">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900">Dados do perfil</h2>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            )}
          </div>

          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            onChange={handleAvatarSelected}
            className="hidden"
          />

          <form onSubmit={handleSaveProfileSubmit} className="mt-5 space-y-5">
            <div className="flex flex-col items-center">
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                className="group relative flex h-24 w-24 items-center justify-center overflow-hidden rounded-full bg-slate-100 text-slate-400 ring-2 ring-[#0E7A34]/20 transition hover:ring-[#0E7A34]"
              >
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt="Foto de perfil"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <UserIcon className="h-10 w-10" />
                )}
                <span className="absolute inset-0 flex items-center justify-center bg-black/35 text-white opacity-0 transition group-hover:opacity-100">
                  <Camera className="h-6 w-6" />
                </span>
              </button>
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                className="mt-2 text-xs font-semibold text-[#0E7A34] hover:underline"
              >
                {avatarUrl ? 'Alterar foto de perfil' : 'Adicionar foto de perfil'}
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600">
                Seu nome
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 h-11 w-full border-b-2 border-slate-200 bg-transparent px-1 text-sm text-slate-900 focus:border-[#0E7A34] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600">
                Recado
              </label>
              <input
                type="text"
                value={statusMessage}
                onChange={(e) => setStatusMessage(e.target.value)}
                placeholder="Disponível"
                className="mt-1 h-11 w-full border-b-2 border-slate-200 bg-transparent px-1 text-sm text-slate-900 focus:border-[#0E7A34] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600">
                {isVirtualLinePrefix(editPhone || initialPhone)
                  ? 'Linha Virtual ChatFi'
                  : 'Número verificado'}
              </label>
              <p className="mt-1 font-mono text-sm font-semibold text-slate-700 tabular-nums">
                {editPhone || initialPhone}
              </p>
            </div>

            {errorInfo && (
              <p className="rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700">
                {errorInfo.message}
              </p>
            )}

            <div className="flex gap-2.5 pt-2">
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="h-11 flex-1 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
              )}
              <button
                type="submit"
                disabled={busy}
                className="h-11 flex-1 rounded-xl bg-[#0E7A34] text-xs font-semibold text-white hover:bg-[#0B5D27] disabled:opacity-50"
              >
                {busy ? 'Salvando...' : 'Salvar'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // --- FULL-SCREEN UNIFIED LOGIN & VERIFICATION FLOW ---
  const stepIndex =
    step === 'welcome'
      ? 0
      : step === 'phone' || step === 'cpf'
        ? 1
        : step === 'otp'
          ? 2
          : 3;

  return (
    <div className="relative min-h-[100dvh] w-full max-w-full overflow-x-hidden bg-white md:bg-[#EFF3F6]">
      {/* Invisible Firebase Phone Auth reCAPTCHA Mount Point */}
      <div id="zapei-recaptcha-container" />

      {/* Official ChatFi Top Emerald Ribbon (Desktop) */}
      <div className="hidden md:block h-52 w-full bg-[#0B5D27]">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-6 pt-7 text-white">
          <ChatFiLogo className="h-11 w-11 rounded-xl shadow-md ring-2 ring-white/20" />
          <span className="text-lg font-extrabold tracking-wide">ChatFi</span>
        </div>
      </div>

      {/* Main Content Container */}
      <div className="mx-auto flex min-h-[100dvh] md:min-h-0 max-w-5xl flex-col justify-center md:-mt-32 md:px-6 md:pb-12">
        <div className="flex flex-1 md:flex-none flex-col md:flex-row overflow-hidden bg-white md:rounded-2xl md:border md:border-slate-200 md:shadow-lg">
          {/* Desktop Left Column — Clean Guidance */}
          <div className="hidden md:flex md:w-5/12 flex-col justify-between border-r border-slate-100 bg-[#F8FAFC] p-9">
            <div>
              <h2 className="text-2xl font-bold tracking-tight text-slate-900">
                {step === 'cpf'
                  ? 'Entre no ChatFi com seu CPF e Linha Virtual'
                  : 'Entre no ChatFi com Telefone ou CPF'}
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
                {step === 'cpf'
                  ? 'Crie sua Linha Virtual exclusiva (CFI-XXXX-XXXX) protegida por criptografia LGPD (1 conta por CPF) e converse livremente com qualquer pessoa no ChatFi.'
                  : 'Use seu número de celular com verificação por SMS ou entre com CPF e Linha Virtual exclusiva. Todos os usuários se encontram e conversam entre si.'}
              </p>

              <ol className="mt-8 space-y-5 text-sm text-slate-700">
                {step === 'cpf'
                  ? [
                      {
                        num: '1',
                        title: '1 Linha Virtual exclusiva por CPF',
                        desc: 'Seu CPF é protegido via hash SHA-256 (LGPD) e gera uma Linha Virtual CFI-XXXX-XXXX.',
                        done: false,
                        active: true,
                      },
                      {
                        num: '2',
                        title: 'E-mail de recuperação seguro',
                        desc: 'Esqueceu a senha? Recupere o acesso facilmente pelo e-mail cadastrado.',
                        done: false,
                        active: false,
                      },
                      {
                        num: '3',
                        title: 'Primeiro acesso direto neste aparelho',
                        desc: 'No primeiro cadastro você entra na hora como Aparelho Principal; QR Code só é pedido ao conectar um 2º aparelho.',
                        done: false,
                        active: false,
                      },
                    ].map((item) => (
                      <li key={item.num} className="flex items-start gap-3.5">
                        <span
                          className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold transition ${
                            item.active
                              ? 'bg-[#0E7A34] text-white'
                              : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {item.num}
                        </span>
                        <div>
                          <p className="font-semibold text-slate-900">{item.title}</p>
                          <p className="mt-0.5 text-xs text-slate-500">{item.desc}</p>
                        </div>
                      </li>
                    ))
                  : [
                      ...(step === 'welcome' && !isInstalled
                        ? [
                            {
                              num: '1',
                              title: 'Adicione à Tela de Início primeiro',
                              desc: 'Instale o app antes de entrar para não precisar fazer login duas vezes ao abrir pela tela inicial.',
                              done: false,
                              active: true,
                            },
                          ]
                        : []),
                      {
                        num: step === 'welcome' && !isInstalled ? '2' : '1',
                        title: 'Escolha Telefone (SMS) ou CPF',
                        desc: 'Entre com seu celular (+55) ou crie sua Linha Virtual exclusiva com CPF.',
                        done: stepIndex > 1,
                        active: step === 'welcome' ? isInstalled : stepIndex <= 1,
                      },
                      {
                        num: step === 'welcome' && !isInstalled ? '3' : '2',
                        title: 'Confirme sua identidade',
                        desc: 'Valide o código SMS de 6 dígitos ou sua senha vinculada ao CPF.',
                        done: stepIndex > 2,
                        active: stepIndex === 2,
                      },
                      ...(step === 'welcome' && !isInstalled
                        ? []
                        : [
                            {
                              num: '3',
                              title: 'Acesso direto no 1º aparelho',
                              desc: 'Contas novas entram imediatamente neste aparelho como Aparelho Principal, sem QR Code.',
                              done: false,
                              active: stepIndex === 3,
                            },
                          ]),
                    ].map((item) => (
                      <li key={item.num} className="flex items-start gap-3.5">
                        <span
                          className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold transition ${
                            item.done
                              ? 'bg-[#0E7A34] text-white'
                              : item.active
                                ? 'bg-[#0D2B3E] text-white'
                                : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {item.done ? <Check className="h-4 w-4" /> : item.num}
                        </span>
                        <div>
                          <p className="font-semibold text-slate-900">{item.title}</p>
                          <p className="mt-0.5 text-xs text-slate-500">{item.desc}</p>
                        </div>
                      </li>
                    ))}
              </ol>
            </div>

            <div className="mt-8 flex items-center gap-2 border-t border-slate-200 pt-5 text-xs text-slate-500">
              <Lock className="h-4 w-4 shrink-0 text-[#0E7A34]" />
              <span>Mensagens, chamadas de voz/vídeo e compras são gratuitas para sempre.</span>
            </div>
          </div>

          {/* Right Column (Full Screen on Mobile) */}
          <div className="flex flex-1 flex-col justify-between px-4 sm:px-8 pt-safe pb-safe md:py-10 min-h-[100dvh] md:min-h-[540px]">
            {/* STEP 1: WELCOME */}
            {step === 'welcome' && (
              <>
                <div className="flex flex-1 flex-col items-center justify-center text-center py-4 md:py-0">
                  <ChatFiLogo className="h-20 w-20 sm:h-24 sm:w-24 rounded-3xl border border-slate-200/80 shadow-sm" />

                  <h1 className="mt-5 sm:mt-7 text-2xl font-bold tracking-tight text-slate-900">
                    Boas-vindas ao ChatFi
                  </h1>
                  <p className="mt-2.5 max-w-sm text-sm leading-relaxed text-slate-500">
                    Ao prosseguir, você concorda com a nossa{' '}
                    <button
                      type="button"
                      onClick={() => setPolicyPreviewTab('privacy')}
                      className="font-semibold text-[#0E7A34] underline decoration-[#0E7A34]/40 underline-offset-2 hover:text-[#0B5D27]"
                    >
                      Política de Privacidade
                    </button>{' '}
                    e os{' '}
                    <button
                      type="button"
                      onClick={() => setPolicyPreviewTab('terms')}
                      className="font-semibold text-[#0E7A34] underline decoration-[#0E7A34]/40 underline-offset-2 hover:text-[#0B5D27]"
                    >
                      Termos de Serviço
                    </button>
                    .
                  </p>

                  {!isInstalled && (
                    <div className="mt-5 w-full max-w-sm rounded-2xl border border-emerald-200 bg-emerald-50/80 p-4 text-left shadow-xs dark:border-emerald-500/30">
                      <div className="flex items-start gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0E7A34] text-white shadow-xs">
                          <Smartphone className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-extrabold uppercase tracking-wide text-[#0E7A34]">
                            1º passo · Adicione à Tela de Início
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-slate-700">
                            Adicione o ChatFi à tela inicial <strong>antes</strong> de entrar para evitar fazer login duas vezes ao abrir o app instalado.
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          if (isInstallable) {
                            void install();
                          } else {
                            setShowInstallGuide((prev) => !prev);
                          }
                        }}
                        className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#0E7A34] px-4 text-xs font-bold tracking-wide text-white uppercase shadow-sm transition hover:bg-[#0B5D27] active:scale-[0.99]"
                      >
                        {isInstallable ? (
                          <Download className="h-4 w-4 shrink-0" />
                        ) : (
                          <Smartphone className="h-4 w-4 shrink-0" />
                        )}
                        <span>Adicionar à Tela de Início</span>
                      </button>

                      {!isInstallable && showInstallGuide && (
                        <div className="mt-3 rounded-xl border border-emerald-200/80 bg-white/95 p-3 text-[11px] leading-relaxed text-slate-700 space-y-1">
                          {isIOS ? (
                            <>
                              <p>
                                1. Toque no botão <strong>Compartilhar</strong> na barra do Safari.
                              </p>
                              <p>
                                2. Selecione <strong>Adicionar à Tela de Início</strong>.
                              </p>
                              <p>
                                3. Abra o <strong>ChatFi</strong> pelo ícone criado na tela inicial e faça seu login lá.
                              </p>
                            </>
                          ) : (
                            <>
                              <p>
                                1. Abra o menu do navegador (<strong>⋮</strong> ou ícone na barra de endereço).
                              </p>
                              <p>
                                2. Toque em <strong>Adicionar à tela inicial</strong> ou <strong>Instalar aplicativo</strong>.
                              </p>
                              <p>
                                3. Abra o <strong>ChatFi</strong> pelo ícone na tela inicial e faça seu login lá.
                              </p>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="mt-6 w-full max-w-sm mx-auto space-y-2.5">
                  {!isInstalled && (
                    <p className="text-center text-[11px] font-semibold text-slate-500">
                      Já abriu pela Tela de Início ou prefere entrar direto pelo navegador?
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setErrorInfo(null);
                      setStep('phone');
                    }}
                    className={
                      isInstalled
                        ? 'h-12 w-full rounded-full bg-[#0E7A34] text-sm font-bold tracking-wide text-white uppercase shadow-sm transition hover:bg-[#0B5D27] active:scale-[0.99]'
                        : 'h-11 w-full rounded-full bg-[#0D2B3E] text-xs font-bold tracking-wide text-white uppercase shadow-sm transition hover:bg-[#091f2d] active:scale-[0.99] dark:border dark:border-white/15 dark:bg-slate-800 dark:hover:bg-slate-700'
                    }
                  >
                    Concordar e entrar por Telefone
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setErrorInfo(null);
                      setCpfResetNotice('');
                      setStep('cpf');
                    }}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-full border-2 border-[#0E7A34] bg-white text-xs font-bold tracking-wide text-[#0E7A34] uppercase transition hover:bg-emerald-50 active:scale-[0.99]"
                  >
                    <CreditCard className="h-4 w-4" />
                    Entrar com CPF (Linha Virtual)
                  </button>
                  <p className="pt-1 text-center text-xs text-slate-400">
                    ChatFi · Mensagens, Ligações e Vitrines
                  </p>
                  <div className="pt-1 text-center">
                    <button
                      type="button"
                      onClick={() => {
                        setErrorInfo(null);
                        setAdminIdentifier('SUPORTE-CHATFI');
                        setAdminPassword('');
                        setStep('admin');
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400 transition hover:text-[#0E7A34]"
                    >
                      <Shield className="h-3 w-3" />
                      Acesso administrativo (SUPORTE-CHATFI)
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* STEP 2A: PHONE ENTRY (With Dual Login Switcher) */}
            {step === 'phone' && (
              <form
                onSubmit={handleRequestConfirmDialog}
                className="flex flex-1 flex-col justify-between"
              >
                <div className="mx-auto w-full max-w-sm">
                  <div className="flex items-center justify-center relative">
                    <button
                      type="button"
                      onClick={() => {
                        setErrorInfo(null);
                        setStep('welcome');
                      }}
                      className="absolute left-0 flex h-10 w-10 items-center justify-center rounded-full text-slate-600 hover:bg-slate-100"
                      aria-label="Voltar"
                    >
                      <ArrowLeft className="h-5 w-5" />
                    </button>
                    <h1 className="text-lg font-bold text-[#0E7A34]">
                      Entrar no ChatFi
                    </h1>
                  </div>

                  {/* Dual Auth Method Switcher */}
                  <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
                    <button
                      type="button"
                      onClick={() => {
                        setErrorInfo(null);
                        setStep('phone');
                      }}
                      className="flex h-9 items-center justify-center gap-1.5 rounded-lg bg-white text-xs font-bold text-[#0E7A34] shadow-xs"
                    >
                      <Phone className="h-3.5 w-3.5" />
                      Telefone (SMS)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setErrorInfo(null);
                        setCpfResetNotice('');
                        setStep('cpf');
                      }}
                      className="flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold text-slate-600 transition hover:text-slate-900"
                    >
                      <CreditCard className="h-3.5 w-3.5" />
                      Entrar com CPF
                    </button>
                  </div>

                  <p className="mt-4 text-center text-xs leading-relaxed text-slate-600">
                    Insira seu número de telefone. O ChatFi enviará um código SMS de 6 dígitos para verificar sua conta.
                  </p>

                  {/* Country Dropdown with Bottom Border */}
                  <div className="relative mt-7">
                    <select
                      aria-label="País"
                      value={selectedCountry.code}
                      onChange={(e) => handleCountryChange(e.target.value)}
                      className="h-11 w-full appearance-none border-b-2 border-[#0E7A34] bg-transparent pr-8 text-center text-sm font-medium text-slate-900 focus:outline-none"
                    >
                      {COUNTRIES.map((country) => (
                        <option key={country.code} value={country.code}>
                          {country.name}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-[#0E7A34]" />
                  </div>

                  {/* Classic +DDI | Phone Number Split Underlines */}
                  <div className="mt-4 flex items-end gap-3">
                    <div className="flex w-24 items-center border-b-2 border-[#0E7A34] pb-1">
                      <span className="pl-1 font-mono text-base font-medium text-slate-500">
                        +
                      </span>
                      <input
                        type="tel"
                        aria-label="Código do país"
                        value={dialCode}
                        onChange={(e) => handleDialInput(e.target.value)}
                        className="h-9 w-full bg-transparent text-center font-mono text-base font-medium text-slate-900 tabular-nums focus:outline-none"
                      />
                    </div>
                    <div className="flex-1 border-b-2 border-[#0E7A34] pb-1">
                      <input
                        type="tel"
                        autoFocus
                        required
                        aria-label="Número de telefone"
                        value={localPhone}
                        onChange={(e) =>
                          setLocalPhone(formatLocalNumberInput(cleanDial, e.target.value))
                        }
                        placeholder="número de telefone"
                        className="h-9 w-full bg-transparent px-1 font-mono text-base text-slate-900 placeholder:font-sans placeholder:text-sm placeholder:text-slate-400 tabular-nums focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Visible reCAPTCHA mount point (shown when manual verification is active) */}
                  <div
                    id="zapei-recaptcha-visible-container"
                    className={useVisibleRecaptcha ? 'mt-4 flex justify-center' : 'hidden'}
                  />

                  {/* Error & Actionable Firebase Phone Setup Helper */}
                  {errorInfo && (
                    <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-left text-xs text-amber-900 space-y-2">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                        <p className="font-medium leading-relaxed">{errorInfo.message}</p>
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSendRealSms(true)}
                          className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-amber-950 hover:bg-amber-100/70 disabled:opacity-50"
                        >
                          Tentar com verificação manual (reCAPTCHA)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setErrorInfo(null);
                            setCpfResetNotice('');
                            setStep('cpf');
                          }}
                          className="rounded-lg bg-[#0E7A34] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-[#0B5D27]"
                        >
                          Entrar com CPF (sem SMS)
                        </button>
                      </div>
                      {errorInfo.needsConsoleSetup && (
                        <div className="border-t border-amber-200/80 pt-2 text-[11px] leading-relaxed text-amber-800 space-y-1.5">
                          <p className="font-semibold">
                            Como ativar/conferir o SMS no seu projeto Firebase:
                          </p>
                          <ol className="list-decimal pl-4 space-y-0.5">
                            <li>
                              Abra <strong>Authentication &gt; Sign-in method &gt; Telefone</strong> e confirme se está ativo.
                            </li>
                            <li>
                              Em <strong>Authentication &gt; Settings &gt; Authorized domains</strong>, verifique se o domínio atual está listado.
                            </li>
                            <li>
                              Para SMS real no Brasil (+55), confirme o plano <strong>Blaze</strong> e libere o <strong>Brasil (+55)</strong> em <strong>Política de região de SMS</strong> (ou cadastre seu número em <strong>Números de telefone para teste</strong>).
                            </li>
                          </ol>
                          <a
                            href={firebaseProvidersUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 pt-1 font-semibold text-[#0E7A34] underline"
                          >
                            Abrir Provedores no Firebase Console
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="mt-8 pb-14 md:pb-0 mx-auto w-full max-w-sm">
                  <button
                    type="submit"
                    disabled={busy}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#0E7A34] text-sm font-bold tracking-wide text-white uppercase shadow-sm transition hover:bg-[#0B5D27] disabled:opacity-50"
                  >
                    {busy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Enviando SMS...
                      </>
                    ) : (
                      'Avançar'
                    )}
                  </button>
                </div>
              </form>
            )}

            {/* STEP 2B: CPF + RECOVERY EMAIL AUTH (Entrar / Criar Conta + Esqueci Minha Senha) */}
            {step === 'cpf' && (
              <form
                onSubmit={handleCpfSubmit}
                className="flex flex-1 flex-col justify-between"
              >
                <div className="mx-auto w-full max-w-sm">
                  <div className="flex items-center justify-center relative">
                    <button
                      type="button"
                      onClick={() => {
                        setErrorInfo(null);
                        setCpfResetNotice('');
                        setStep('welcome');
                      }}
                      className="absolute left-0 flex h-10 w-10 items-center justify-center rounded-full text-slate-600 hover:bg-slate-100"
                      aria-label="Voltar"
                    >
                      <ArrowLeft className="h-5 w-5" />
                    </button>
                    <h1 className="text-lg font-bold text-[#0E7A34]">
                      Entrar com CPF
                    </h1>
                  </div>

                  {/* Dual Auth Method Switcher */}
                  <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
                    <button
                      type="button"
                      onClick={() => {
                        setErrorInfo(null);
                        setCpfResetNotice('');
                        setStep('phone');
                      }}
                      className="flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold text-slate-600 transition hover:text-slate-900"
                    >
                      <Phone className="h-3.5 w-3.5" />
                      Telefone (SMS)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setErrorInfo(null);
                        setStep('cpf');
                      }}
                      className="flex h-9 items-center justify-center gap-1.5 rounded-lg bg-white text-xs font-bold text-[#0E7A34] shadow-xs"
                    >
                      <CreditCard className="h-3.5 w-3.5" />
                      Entrar com CPF
                    </button>
                  </div>

                  {/* Entrar / Criar Conta Sub-Tabs */}
                  <div className="mt-3 flex border-b border-slate-200">
                    <button
                      type="button"
                      onClick={() => {
                        setCpfSubMode('login');
                        setErrorInfo(null);
                        setCpfResetNotice('');
                      }}
                      className={`flex-1 pb-2.5 text-xs font-bold transition border-b-2 ${
                        cpfSubMode === 'login'
                          ? 'border-[#0E7A34] text-[#0E7A34]'
                          : 'border-transparent text-slate-500 hover:text-slate-700'
                      }`}
                    >
                      Entrar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCpfSubMode('register');
                        setErrorInfo(null);
                        setCpfResetNotice('');
                      }}
                      className={`flex-1 pb-2.5 text-xs font-bold transition border-b-2 ${
                        cpfSubMode === 'register'
                          ? 'border-[#0E7A34] text-[#0E7A34]'
                          : 'border-transparent text-slate-500 hover:text-slate-700'
                      }`}
                    >
                      Criar Conta
                    </button>
                  </div>

                  <div className="mt-4 space-y-3.5">
                    {cpfSubMode === 'register' && (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700">
                          Nome completo
                        </label>
                        <div className="relative mt-1">
                          <UserIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                          <input
                            type="text"
                            required
                            value={cpfName}
                            onChange={(e) => setCpfName(e.target.value)}
                            placeholder="Como você quer aparecer no ChatFi"
                            className="h-11 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 focus:border-[#0E7A34] focus:outline-none"
                          />
                        </div>
                      </div>
                    )}

                    {/* CPF with mask 000.000.000-00 and live mathematical validation */}
                    <div>
                      <div className="flex items-center justify-between">
                        <label className="block text-xs font-semibold text-slate-700">
                          CPF
                        </label>
                        {cpfComplete && (
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                              cpfValid ? 'text-[#0E7A34]' : 'text-red-600'
                            }`}
                          >
                            {cpfValid ? (
                              <>
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                CPF válido
                              </>
                            ) : (
                              'CPF inválido'
                            )}
                          </span>
                        )}
                      </div>
                      <div className="relative mt-1">
                        <CreditCard className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          inputMode="numeric"
                          required
                          maxLength={14}
                          value={cpfInput}
                          onChange={(e) => {
                            setCpfInput(formatCpfMask(e.target.value));
                            setErrorInfo(null);
                          }}
                          placeholder="000.000.000-00"
                          className={`h-11 w-full rounded-xl border bg-white pl-9 pr-3 font-mono text-sm text-slate-900 tabular-nums focus:outline-none ${
                            cpfComplete && !cpfValid
                              ? 'border-red-300 focus:border-red-500'
                              : 'border-slate-300 focus:border-[#0E7A34]'
                          }`}
                        />
                      </div>
                      {cpfValid && cpfLookupStatus !== 'idle' && (
                        <p
                          className={`mt-1.5 text-[11px] font-medium ${
                            cpfLookupStatus === 'new'
                              ? 'text-[#0E7A34]'
                              : cpfLookupStatus === 'existing'
                                ? 'text-[#0D2B3E]'
                                : 'text-slate-500'
                          }`}
                        >
                          {cpfLookupStatus === 'checking'
                            ? 'Verificando CPF...'
                            : cpfLookupStatus === 'new'
                              ? 'Primeiro acesso detectado — preencha os dados para criar sua conta e entrar direto neste aparelho.'
                              : cpfSubMode === 'register'
                                ? 'Este CPF já possui 1 Linha Virtual ativa no ChatFi (limite de 1 Linha Virtual por CPF). Entre na sua conta existente ou use uma linha real de operadora.'
                                : 'Conta já cadastrada — digite sua senha para entrar.'}
                        </p>
                      )}
                    </div>

                    {cpfSubMode === 'register' && (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700">
                          E-mail de recuperação
                        </label>
                        <div className="relative mt-1">
                          <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                          <input
                            type="email"
                            required
                            autoComplete="email"
                            value={cpfEmail}
                            onChange={(e) => setCpfEmail(e.target.value)}
                            placeholder="seuemail@exemplo.com"
                            className="h-11 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 focus:border-[#0E7A34] focus:outline-none"
                          />
                        </div>
                        <p className="mt-1 text-[11px] text-slate-500">
                          Usado apenas para recuperar sua senha caso esqueça.
                        </p>
                      </div>
                    )}

                    {/* Password input */}
                    <div>
                      <div className="flex items-center justify-between">
                        <label className="block text-xs font-semibold text-slate-700">
                          Senha
                        </label>
                        {cpfSubMode === 'login' && (
                          <button
                            type="button"
                            disabled={cpfResetBusy}
                            onClick={() => void handleCpfForgotPassword()}
                            className="text-[11px] font-bold text-[#0E7A34] hover:underline disabled:opacity-50"
                          >
                            {cpfResetBusy ? 'Enviando link...' : 'Esqueci minha senha'}
                          </button>
                        )}
                      </div>
                      <div className="relative mt-1">
                        <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                        <input
                          type={showCpfPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          autoComplete={
                            cpfSubMode === 'register' ? 'new-password' : 'current-password'
                          }
                          value={cpfPassword}
                          onChange={(e) => setCpfPassword(e.target.value)}
                          placeholder={
                            cpfSubMode === 'register' ? 'Mínimo 6 caracteres' : 'Digite sua senha'
                          }
                          className="h-11 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-10 text-sm text-slate-900 focus:border-[#0E7A34] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowCpfPassword((v) => !v)}
                          aria-label={showCpfPassword ? 'Ocultar senha' : 'Ver senha'}
                          className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          {showCpfPassword ? (
                            <EyeOff className="h-4 w-4" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    {cpfSubMode === 'register' && (
                      <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-900">
                        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#0E7A34]" />
                        <span>
                          Proteção LGPD: seu CPF é convertido em hash SHA-256 e libera{' '}
                          <strong>1 Linha Virtual exclusiva (CFI-XXXX-XXXX)</strong>.
                        </span>
                      </div>
                    )}

                    {cpfResetNotice && (
                      <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-900">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#0E7A34]" />
                        <span>{cpfResetNotice}</span>
                      </div>
                    )}

                    {errorInfo && (
                      <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 space-y-1.5">
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                          <p className="font-medium leading-relaxed">{errorInfo.message}</p>
                        </div>
                        {errorInfo.needsConsoleSetup && (
                          <a
                            href={firebaseProvidersUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-[#0E7A34] underline"
                          >
                            Ativar E-mail/senha no Firebase Console
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-6 pb-14 md:pb-0 mx-auto w-full max-w-sm">
                  <button
                    type="submit"
                    disabled={busy || !cpfValid}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#0E7A34] text-sm font-bold tracking-wide text-white uppercase shadow-sm transition hover:bg-[#0B5D27] disabled:opacity-50"
                  >
                    {busy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {cpfSubMode === 'register'
                          ? 'Criando Linha Virtual...'
                          : 'Entrando...'}
                      </>
                    ) : cpfSubMode === 'register' ? (
                      'Criar Conta e Linha Virtual'
                    ) : (
                      'Entrar no ChatFi'
                    )}
                  </button>
                </div>
              </form>
            )}

            {/* STEP 2C: ADMINISTRATIVE ACCESS (SUPORTE-CHATFI / CFI-6178-2601) */}
            {step === 'admin' && (
              <form
                onSubmit={handleAdminPasswordSubmit}
                className="flex flex-1 flex-col justify-between"
              >
                <div className="mx-auto w-full max-w-sm">
                  <div className="flex items-center justify-center relative">
                    <button
                      type="button"
                      onClick={() => {
                        setErrorInfo(null);
                        setStep('welcome');
                      }}
                      className="absolute left-0 flex h-10 w-10 items-center justify-center rounded-full text-slate-600 hover:bg-slate-100"
                      aria-label="Voltar"
                    >
                      <ArrowLeft className="h-5 w-5" />
                    </button>
                    <h1 className="text-lg font-bold text-[#0E7A34]">
                      Central de Controle
                    </h1>
                  </div>

                  <p className="mt-3 text-center text-xs leading-relaxed text-slate-600">
                    Acesso exclusivo para a equipe administrativa do ChatFi (
                    <strong className="font-mono text-slate-800">SUPORTE-CHATFI</strong> ·{' '}
                    <strong className="font-mono text-slate-800">CFI-6178-2601</strong>).
                  </p>

                  <div className="mt-5 space-y-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Código de acesso ou e-mail administrativo
                      </label>
                      <div className="relative mt-1">
                        <Shield className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          required
                          value={adminIdentifier}
                          onChange={(e) => {
                            setAdminIdentifier(e.target.value);
                            setErrorInfo(null);
                          }}
                          placeholder="SUPORTE-CHATFI, CFI-6178-2601 ou e-mail"
                          className="h-11 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 font-mono text-xs text-slate-900 focus:border-[#0E7A34] focus:outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Senha administrativa
                      </label>
                      <div className="relative mt-1">
                        <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                        <input
                          type={showAdminPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          autoComplete="current-password"
                          value={adminPassword}
                          onChange={(e) => {
                            setAdminPassword(e.target.value);
                            setErrorInfo(null);
                          }}
                          placeholder="Digite a senha administrativa"
                          className="h-11 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-10 text-sm text-slate-900 focus:border-[#0E7A34] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowAdminPassword((v) => !v)}
                          aria-label={showAdminPassword ? 'Ocultar senha' : 'Ver senha'}
                          className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          {showAdminPassword ? (
                            <EyeOff className="h-4 w-4" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    {errorInfo && (
                      <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                        <p className="font-medium leading-relaxed">{errorInfo.message}</p>
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-6 pb-14 md:pb-0 mx-auto w-full max-w-sm space-y-2.5">
                  <button
                    type="submit"
                    disabled={busy || !adminIdentifier.trim() || adminPassword.length < 6}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#0E7A34] text-sm font-bold tracking-wide text-white uppercase shadow-sm transition hover:bg-[#0B5D27] disabled:opacity-50"
                  >
                    {busy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Validando acesso...
                      </>
                    ) : (
                      'Entrar na Central de Controle'
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleAdminGoogleSubmit()}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-full border-2 border-slate-300 bg-white text-xs font-bold text-slate-700 transition hover:border-[#0E7A34] hover:text-[#0E7A34] disabled:opacity-50"
                  >
                    <ShieldCheck className="h-4 w-4 text-[#0E7A34]" />
                    Entrar com Google (Conta Admin)
                  </button>
                </div>
              </form>
            )}

            {/* STEP 3: 6-DIGIT SMS VERIFICATION (Identical to WhatsApp OTP Screen) */}
            {step === 'otp' && (
              <div className="flex flex-1 flex-col justify-between">
                <div className="mx-auto w-full max-w-sm text-center">
                  <div className="flex items-center justify-center relative">
                    <button
                      type="button"
                      onClick={() => {
                        setErrorInfo(null);
                        setStep('phone');
                      }}
                      className="absolute left-0 flex h-10 w-10 items-center justify-center rounded-full text-slate-600 hover:bg-slate-100"
                      aria-label="Voltar"
                    >
                      <ArrowLeft className="h-5 w-5" />
                    </button>
                    <h1 className="text-base font-bold text-[#0E7A34]">
                      Verificando {formattedFullPhone}
                    </h1>
                  </div>

                  <p className="mt-4 text-xs leading-relaxed text-slate-600">
                    Enviamos um SMS com um código de 6 dígitos para{' '}
                    <strong className="font-mono text-slate-900 tabular-nums">
                      {formattedFullPhone}
                    </strong>
                    .{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setErrorInfo(null);
                        setStep('phone');
                      }}
                      className="font-semibold text-[#0E7A34] hover:underline"
                    >
                      Número errado?
                    </button>
                  </p>

                  {/* 6-Digit Split OTP Boxes (- - -   - - -) */}
                  <div className="mt-8 flex items-center justify-center gap-1.5 sm:gap-2">
                    {otpDigits.map((digit, idx) => (
                      <React.Fragment key={idx}>
                        <input
                          ref={(el) => {
                            otpRefs.current[idx] = el;
                          }}
                          type="text"
                          inputMode="numeric"
                          autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                          maxLength={6}
                          value={digit}
                          disabled={busy}
                          onChange={(e) => handleOtpDigitChange(idx, e.target.value)}
                          onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                          className="h-11 w-9 sm:h-12 sm:w-10 border-b-2 border-[#0E7A34] bg-slate-50/70 text-center font-mono text-lg sm:text-xl font-bold text-slate-900 tabular-nums focus:bg-emerald-50/40 focus:outline-none disabled:opacity-50"
                        />
                        {idx === 2 && (
                          <span className="px-0.5 sm:px-1 font-mono text-base sm:text-lg text-slate-400">–</span>
                        )}
                      </React.Fragment>
                    ))}
                  </div>

                  <p className="mt-3 text-xs text-slate-500">
                    Insira o código de 6 dígitos
                  </p>

                  {/* Resend SMS & Troubleshooting Row */}
                  <div className="mt-6 flex flex-col items-center gap-2 border-t border-slate-100 pt-5">
                    {resendSeconds > 0 ? (
                      <span className="font-mono text-xs text-slate-500 tabular-nums">
                        Reenviar SMS em 00:
                        {resendSeconds.toString().padStart(2, '0')}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleSendRealSms(false)}
                        disabled={busy}
                        className="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-semibold text-[#0E7A34] hover:underline disabled:opacity-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Reenviar SMS
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setShowSmsHelp((v) => !v)}
                      className="text-xs font-semibold text-slate-500 underline-offset-2 hover:text-[#0D2B3E] hover:underline"
                    >
                      {showSmsHelp ? 'Ocultar ajuda do SMS' : 'Não recebeu o SMS?'}
                    </button>
                  </div>

                  {/* Visible reCAPTCHA mount point when retrying manually from OTP screen */}
                  <div
                    id="zapei-recaptcha-visible-container"
                    className={useVisibleRecaptcha ? 'mt-3 flex justify-center' : 'hidden'}
                  />

                  {showSmsHelp && (
                    <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-left text-xs text-slate-700 space-y-2">
                      <p className="font-bold text-slate-900">
                        Se o SMS não chegou para{' '}
                        <span className="font-mono">{e164Phone}</span>:
                      </p>
                      <ul className="list-disc pl-4 space-y-1 text-[11px] leading-relaxed text-slate-600">
                        <li>
                          Confira se o número tem <strong>DDD + 9 + 8 dígitos</strong> (sem 0 antes do DDD).
                        </li>
                        <li>
                          Aguarde até <strong>2 minutos</strong> e verifique a pasta{' '}
                          <strong>Spam e bloqueados</strong> no aplicativo de Mensagens do celular.
                        </li>
                        <li>
                          Se o número estiver cadastrado como <em>número de teste</em> no Firebase, nenhum SMS real é enviado — digite o código fixo cadastrado no console.
                        </li>
                      </ul>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSendRealSms(true)}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                        >
                          Reenviar com reCAPTCHA manual
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setErrorInfo(null);
                            setCpfResetNotice('');
                            setStep('cpf');
                          }}
                          className="rounded-lg bg-[#0E7A34] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-[#0B5D27]"
                        >
                          Entrar com CPF (sem SMS)
                        </button>
                      </div>
                    </div>
                  )}

                  {errorInfo && (
                    <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-left text-xs text-red-700 space-y-2">
                      <p className="font-medium leading-relaxed">{errorInfo.message}</p>
                      {errorInfo.needsConsoleSetup && (
                        <a
                          href={firebaseProvidersUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-[#0E7A34] underline"
                        >
                          Abrir Provedores no Firebase Console
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  )}
                </div>

                <div className="mt-8 mx-auto w-full max-w-sm">
                  <button
                    type="button"
                    disabled={busy || otpDigits.join('').length < 6}
                    onClick={() => void submitOtpCode(otpDigits.join(''))}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#0E7A34] text-sm font-bold tracking-wide text-white uppercase shadow-sm transition hover:bg-[#0B5D27] disabled:opacity-40"
                  >
                    {busy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Verificando...
                      </>
                    ) : (
                      'Verificar código'
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* STEP 4: PROFILE INFO */}
            {step === 'profile' && (
              <form
                onSubmit={handleSaveProfileSubmit}
                className="flex flex-1 flex-col justify-between"
              >
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleAvatarSelected}
                  className="hidden"
                />

                <div className="mx-auto w-full max-w-sm text-center">
                  <h1 className="text-lg font-bold text-[#0E7A34]">Dados do perfil</h1>
                  <p className="mt-2 text-xs leading-relaxed text-slate-500">
                    Insira seu nome e, se desejar, adicione uma foto de perfil.
                  </p>

                  {/* Circular Photo Upload */}
                  <div className="mt-7 flex flex-col items-center">
                    <button
                      type="button"
                      onClick={() => photoInputRef.current?.click()}
                      className="group relative flex h-28 w-28 items-center justify-center overflow-hidden rounded-full bg-slate-100 text-slate-400 transition hover:bg-slate-200"
                      aria-label="Adicionar foto de perfil"
                    >
                      {avatarUrl ? (
                        <img
                          src={avatarUrl}
                          alt="Foto de perfil"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <Camera className="h-10 w-10 text-slate-400" />
                      )}
                      <span className="absolute bottom-1 right-1 flex h-8 w-8 items-center justify-center rounded-full bg-[#0E7A34] text-white shadow">
                        <Camera className="h-4 w-4" />
                      </span>
                    </button>
                  </div>

                  {/* Classic Underline Name Input */}
                  <div className="mt-7 text-left space-y-4">
                    <div>
                      <input
                        type="text"
                        autoFocus
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Digite seu nome"
                        maxLength={80}
                        className="h-11 w-full border-b-2 border-[#0E7A34] bg-transparent px-1 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none"
                      />
                    </div>
                    {authUser?.phoneNumber ? (
                      <p className="text-center font-mono text-xs text-slate-500 tabular-nums">
                        Número verificado:{' '}
                        <strong className="text-slate-700">
                          {formatPhoneDisplay(authUser.phoneNumber)}
                        </strong>
                      </p>
                    ) : !isVirtualLinePrefix(editPhone || initialPhone) ? (
                      <div>
                        <label
                          htmlFor="zapei-profile-cpf-recovery"
                          className="block text-[11px] font-bold text-slate-700"
                        >
                          Confirme seu CPF cadastrado para vincular sua Linha Virtual
                        </label>
                        <input
                          id="zapei-profile-cpf-recovery"
                          type="text"
                          inputMode="numeric"
                          value={cpfInput}
                          onChange={(e) => setCpfInput(formatCpfMask(e.target.value))}
                          placeholder="000.000.000-00"
                          className="mt-1 h-11 w-full border-b-2 border-[#0E7A34] bg-transparent px-1 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
                        />
                      </div>
                    ) : null}
                  </div>

                  {errorInfo && (
                    <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 break-words">
                      {errorInfo.message}
                    </div>
                  )}
                </div>

                <div className="mt-8 mx-auto w-full max-w-sm space-y-3">
                  <button
                    type="submit"
                    disabled={busy}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#0E7A34] text-sm font-bold tracking-wide text-white uppercase shadow-sm transition hover:bg-[#0B5D27] disabled:opacity-50"
                  >
                    {busy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Entrando...
                      </>
                    ) : (
                      'Avançar'
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await signOutFirebase();
                      setStep('welcome');
                    }}
                    className="w-full py-1.5 text-center text-xs font-medium text-slate-500 hover:text-slate-800"
                  >
                    Usar outra conta (telefone ou CPF)
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>

      {/* Phone Number Confirmation Modal */}
      {showConfirmDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-xs rounded-2xl bg-white p-6 shadow-2xl">
            <p className="text-sm text-slate-600">
              Você inseriu o número de telefone:
            </p>
            <p className="mt-3 font-mono text-lg font-bold text-slate-900 tabular-nums">
              {formattedFullPhone}
            </p>
            <p className="mt-3 text-sm text-slate-600">
              Este número está correto ou você deseja editá-lo?
            </p>

            <div className="mt-6 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setShowConfirmDialog(false)}
                className="min-h-[44px] px-3 text-xs font-bold tracking-wide text-[#0E7A34] uppercase hover:bg-emerald-50 rounded-lg"
              >
                Editar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSendRealSms()}
                className="min-h-[44px] px-5 text-xs font-bold tracking-wide text-[#0E7A34] uppercase hover:bg-emerald-50 rounded-lg disabled:opacity-50"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
      {policyPreviewTab && (
        <TermsAndPermissionsModal
          mode="review"
          initialTab={policyPreviewTab}
          onAcceptAndAuthorize={async () => {
            setPolicyPreviewTab(null);
          }}
          onClose={() => setPolicyPreviewTab(null)}
        />
      )}
    </div>
  );
};
