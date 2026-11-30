import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Check,
  Crosshair,
  ExternalLink,
  Loader2,
  MapPin,
  Navigation,
  RefreshCw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildGoogleMapsViewUrl,
  buildOsmEmbedUrl,
  extractCoordsFromText,
  getSavedFixedLocations,
  removeSavedFixedLocation,
  saveFixedLocation,
  type ParsedSharedLocation,
  type SavedFixedLocation,
  type SharedLocationMode,
  type SharedLocationPayload,
} from '../lib/locationMessage';
import { BACK_PRIORITY, useSystemBackHandler } from '../lib/backNavigation';

export interface LocationPickerModalProps {
  peerName: string;
  onClose: () => void;
  onSendLocation: (location: SharedLocationPayload) => Promise<void> | void;
  onSendReferenceText?: (label: string, referenceText: string) => Promise<void> | void;
}

export const LocationPickerModal: React.FC<LocationPickerModalProps> = ({
  peerName,
  onClose,
  onSendLocation,
  onSendReferenceText,
}) => {
  const [mode, setMode] = useState<SharedLocationMode>('current');
  const [sending, setSending] = useState(false);

  // Native browser GPS state (navigator.geolocation — 100% free, no API key)
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | undefined>(undefined);
  const [gpsNote, setGpsNote] = useState('');
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState('');
  const [gpsPermissionDenied, setGpsPermissionDenied] = useState(false);

  // Fixed / Reference location state (zero paid APIs)
  const [fixedLabel, setFixedLabel] = useState('');
  const [fixedAddress, setFixedAddress] = useState('');
  const [fixedCoordsInput, setFixedCoordsInput] = useState('');
  const [fixedCoords, setFixedCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [savedPlaces, setSavedPlaces] = useState<SavedFixedLocation[]>(() =>
    getSavedFixedLocations()
  );
  const [justSavedToast, setJustSavedToast] = useState(false);

  useSystemBackHandler(true, onClose, BACK_PRIORITY.MODAL + 2);

  const requestCurrentGps = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsPermissionDenied(false);
      setGpsError(
        'Seu navegador não suporta geolocalização. Você pode enviar o endereço ou ponto de referência por texto na aba "Localização fixa".'
      );
      return;
    }

    setGpsLoading(true);
    setGpsError('');
    setGpsPermissionDenied(false);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const acc =
          typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy)
            ? pos.coords.accuracy
            : undefined;
        setGpsCoords({ lat, lng });
        setGpsAccuracy(acc);
        setGpsLoading(false);
        setGpsError('');
        setGpsPermissionDenied(false);
      },
      (err) => {
        setGpsLoading(false);
        if (err.code === err.PERMISSION_DENIED) {
          setGpsPermissionDenied(true);
          setGpsError(
            'Permissão de localização negada. Ative o acesso à localização nas configurações do navegador (ícone de cadeado ao lado do endereço) e toque em "Tentar novamente", ou envie um ponto de referência por texto.'
          );
        } else if (err.code === err.TIMEOUT) {
          setGpsPermissionDenied(false);
          setGpsError(
            'Tempo esgotado ao capturar o sinal do GPS. Verifique se a localização do aparelho está ligada e tente novamente, ou envie o ponto de referência por texto.'
          );
        } else {
          setGpsPermissionDenied(false);
          setGpsError(
            'Não foi possível obter sua localização atual pelo GPS. Verifique se o GPS está ativado ou envie o ponto de referência por texto.'
          );
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 10000,
      }
    );
  }, []);

  useEffect(() => {
    requestCurrentGps();
  }, [requestCurrentGps]);

  const handleCoordsInputChange = (raw: string) => {
    setFixedCoordsInput(raw);
    const parsed = extractCoordsFromText(raw);
    setFixedCoords(parsed);
  };

  const handleUseGpsForFixed = () => {
    if (!gpsCoords) {
      requestCurrentGps();
      return;
    }
    setFixedCoords(gpsCoords);
    setFixedCoordsInput(`${gpsCoords.lat.toFixed(6)}, ${gpsCoords.lng.toFixed(6)}`);
  };

  const handleSaveFixedFavorite = () => {
    if (!fixedCoords) return;
    const next = saveFixedLocation({
      label: fixedLabel.trim() || 'Local fixo',
      address: fixedAddress.trim(),
      lat: fixedCoords.lat,
      lng: fixedCoords.lng,
    });
    setSavedPlaces(next);
    setJustSavedToast(true);
    window.setTimeout(() => setJustSavedToast(false), 2000);
  };

  const canSendCurrent = Boolean(gpsCoords);
  const canSendFixed =
    Boolean(fixedCoords) ||
    Boolean(onSendReferenceText && (fixedLabel.trim() || fixedAddress.trim()));
  const canSend = mode === 'current' ? canSendCurrent : canSendFixed;

  const handleConfirmSend = async () => {
    if (!canSend || sending) return;
    setSending(true);
    try {
      if (mode === 'current' && gpsCoords) {
        await onSendLocation({
          mode: 'current',
          lat: gpsCoords.lat,
          lng: gpsCoords.lng,
          label: gpsNote.trim() || undefined,
          accuracyMeters: gpsAccuracy,
        });
      } else if (mode === 'fixed') {
        if (fixedCoords) {
          await onSendLocation({
            mode: 'fixed',
            lat: fixedCoords.lat,
            lng: fixedCoords.lng,
            label: fixedLabel.trim() || 'Localização fixa',
            address: fixedAddress.trim() || undefined,
          });
        } else if (onSendReferenceText && (fixedLabel.trim() || fixedAddress.trim())) {
          await onSendReferenceText(fixedLabel.trim(), fixedAddress.trim());
        }
      }
      onClose();
    } finally {
      setSending(false);
    }
  };

  const previewCoords = mode === 'current' ? gpsCoords : fixedCoords;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 backdrop-blur-[1px] sm:items-center sm:p-4">
      <div className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-3.5">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900">Enviar localização</h3>
            <p className="truncate text-xs text-slate-500">Para {peerName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar seleção de localização"
            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Mode Switcher: Localização atual vs Localização fixa / referência */}
        <div className="grid shrink-0 grid-cols-2 gap-2 border-b border-slate-100 bg-slate-50/80 p-2.5">
          <button
            type="button"
            onClick={() => setMode('current')}
            className={`flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-bold transition ${
              mode === 'current'
                ? 'bg-[#0E7A34] text-white shadow-sm'
                : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100'
            }`}
          >
            <Crosshair className="h-4 w-4 shrink-0" />
            <span>Localização atual</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('fixed')}
            className={`flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-bold transition ${
              mode === 'fixed'
                ? 'bg-[#0284C7] text-white shadow-sm'
                : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100'
            }`}
          >
            <MapPin className="h-4 w-4 shrink-0" />
            <span>Localização fixa</span>
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto">
          {/* Zero-Key Map Preview (OpenStreetMap embed when coordinates are ready) */}
          {previewCoords && (
            <div className="relative h-52 w-full overflow-hidden border-b border-slate-200 bg-slate-100 sm:h-60">
              <iframe
                title="Prévia da localização no mapa"
                src={buildOsmEmbedUrl(previewCoords.lat, previewCoords.lng)}
                className="h-full w-full border-0"
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
              />
              {mode === 'current' && (
                <button
                  type="button"
                  onClick={requestCurrentGps}
                  disabled={gpsLoading}
                  className="absolute bottom-3 right-3 z-10 flex items-center gap-1.5 rounded-full bg-white px-3 py-2 text-xs font-bold text-slate-800 shadow-lg ring-1 ring-slate-200 transition hover:bg-emerald-50 hover:text-[#0E7A34] active:scale-95 disabled:opacity-60"
                >
                  {gpsLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0E7A34]" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5 text-[#0E7A34]" />
                  )}
                  <span>Atualizar GPS</span>
                </button>
              )}
            </div>
          )}

          <div className="space-y-3.5 p-4">
            {mode === 'current' ? (
              <>
                {gpsError ? (
                  <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      <div className="space-y-1">
                        <p className="font-bold text-amber-950">
                          {gpsPermissionDenied
                            ? 'Localização bloqueada no navegador'
                            : 'Não foi possível capturar o GPS'}
                        </p>
                        <p className="leading-relaxed text-amber-900">{gpsError}</p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={requestCurrentGps}
                        disabled={gpsLoading}
                        className="flex h-9 items-center gap-1.5 rounded-xl bg-amber-600 px-3 text-xs font-bold text-white transition hover:bg-amber-700 disabled:opacity-60"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>Tentar novamente</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode('fixed')}
                        className="flex h-9 items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3 text-xs font-bold text-amber-900 transition hover:bg-amber-100/60"
                      >
                        <MapPin className="h-3.5 w-3.5" />
                        <span>Enviar ponto de referência por texto</span>
                      </button>
                    </div>
                  </div>
                ) : gpsLoading && !gpsCoords ? (
                  <div className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-8 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-[#0E7A34]">
                      <Loader2 className="h-6 w-6 animate-spin" />
                    </div>
                    <p className="text-sm font-bold text-slate-800">
                      Obtendo sua localização atual...
                    </p>
                    <p className="max-w-xs text-xs text-slate-500">
                      Permita o acesso à localização no navegador quando solicitado para capturar
                      suas coordenadas pelo GPS.
                    </p>
                  </div>
                ) : gpsCoords ? (
                  <div className="space-y-3">
                    <div className="rounded-2xl border border-emerald-200 bg-emerald-50/75 p-3">
                      <div className="flex items-start gap-2.5">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0E7A34] text-white">
                          <Navigation className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-emerald-950">
                            Localização capturada pelo GPS
                          </p>
                          <p className="mt-0.5 font-mono text-xs font-semibold text-emerald-900">
                            {gpsCoords.lat.toFixed(6)}, {gpsCoords.lng.toFixed(6)}
                          </p>
                          {typeof gpsAccuracy === 'number' && (
                            <p className="mt-0.5 text-[11px] text-emerald-800/80">
                              Precisão aproximada: ~{Math.round(gpsAccuracy)} metros
                            </p>
                          )}
                          <a
                            href={buildGoogleMapsViewUrl(gpsCoords.lat, gpsCoords.lng)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-bold text-[#0E7A34] underline hover:text-[#0B5D27]"
                          >
                            <ExternalLink className="h-3 w-3" />
                            <span>Abrir prévia no Google Maps</span>
                          </a>
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-500">
                        Ponto de referência (opcional)
                      </label>
                      <input
                        type="text"
                        value={gpsNote}
                        onChange={(e) => setGpsNote(e.target.value)}
                        placeholder="Ex.: Em frente à loja, portão verde..."
                        maxLength={90}
                        className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0E7A34] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0E7A34]/15"
                      />
                    </div>
                  </div>
                ) : null}
              </>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    Nome do local fixo
                  </label>
                  <input
                    type="text"
                    value={fixedLabel}
                    onChange={(e) => setFixedLabel(e.target.value)}
                    placeholder="Ex.: Minha loja, Fábrica, Casa, Ponto de retirada..."
                    maxLength={80}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0284C7] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0284C7]/15"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    Endereço ou ponto de referência
                  </label>
                  <input
                    type="text"
                    value={fixedAddress}
                    onChange={(e) => setFixedAddress(e.target.value)}
                    placeholder="Ex.: Rua Exemplo, 123 - Centro, próximo à praça"
                    maxLength={160}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0284C7] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0284C7]/15"
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      Coordenadas ou link do mapa (opcional)
                    </label>
                    <button
                      type="button"
                      onClick={handleUseGpsForFixed}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0284C7] hover:underline"
                    >
                      <Crosshair className="h-3 w-3" />
                      <span>Usar meu GPS atual</span>
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={fixedCoordsInput}
                      onChange={(e) => handleCoordsInputChange(e.target.value)}
                      placeholder="Cole lat, lng ou um link do Google Maps"
                      className="h-10 min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0284C7] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0284C7]/15"
                    />
                    <button
                      type="button"
                      onClick={handleSaveFixedFavorite}
                      disabled={!fixedCoords}
                      title="Salvar este ponto fixo para reutilizar depois"
                      className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-45"
                    >
                      {justSavedToast ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#0E7A34]" />
                          <span className="text-[#0E7A34]">Salvo</span>
                        </>
                      ) : (
                        <>
                          <Bookmark className="h-3.5 w-3.5 text-[#0284C7]" />
                          <span>Salvar</span>
                        </>
                      )}
                    </button>
                  </div>
                  {fixedCoords ? (
                    <p className="mt-1 font-mono text-[11px] text-sky-700">
                      Coordenadas prontas: {fixedCoords.lat.toFixed(6)}, {fixedCoords.lng.toFixed(6)}
                    </p>
                  ) : (
                    <p className="mt-1 text-[11px] text-slate-500">
                      Sem coordenadas, o ChatFi envia o endereço/ponto de referência por texto.
                    </p>
                  )}
                </div>

                {savedPlaces.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      Locais fixos salvos
                    </p>
                    <div className="space-y-1.5">
                      {savedPlaces.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setFixedCoords({ lat: item.lat, lng: item.lng });
                              setFixedCoordsInput(
                                `${item.lat.toFixed(6)}, ${item.lng.toFixed(6)}`
                              );
                              setFixedLabel(item.label);
                              setFixedAddress(item.address);
                            }}
                            className="flex min-w-0 flex-1 items-start gap-2 text-left"
                          >
                            <Bookmark className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0284C7]" />
                            <div className="min-w-0">
                              <p className="truncate text-xs font-bold text-slate-900">
                                {item.label}
                              </p>
                              {item.address && (
                                <p className="truncate text-[11px] text-slate-500">
                                  {item.address}
                                </p>
                              )}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => setSavedPlaces(removeSavedFixedLocation(item.id))}
                            aria-label="Remover local salvo"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer Action */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-slate-200 bg-white px-4 py-3 pb-safe">
          <button
            type="button"
            onClick={onClose}
            className="h-11 rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => void handleConfirmSend()}
            disabled={!canSend || sending}
            className={`flex h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-xs font-bold text-white shadow-sm transition active:scale-[0.99] disabled:opacity-50 ${
              mode === 'current'
                ? 'bg-[#0E7A34] hover:bg-[#0B5D27]'
                : 'bg-[#0284C7] hover:bg-[#0369A1]'
            }`}
          >
            {sending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            <span>
              {mode === 'current'
                ? 'Enviar localização atual'
                : fixedCoords
                  ? 'Enviar localização fixa'
                  : 'Enviar ponto de referência'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};

export interface LocationViewerModalProps {
  location: ParsedSharedLocation;
  senderName: string;
  onClose: () => void;
}

export const LocationViewerModal: React.FC<LocationViewerModalProps> = ({
  location,
  senderName,
  onClose,
}) => {
  useSystemBackHandler(true, onClose, BACK_PRIORITY.LIGHTBOX);

  const isCurrent = location.mode === 'current';

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-[1px] sm:items-center sm:p-4">
      <div className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-3.5">
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900">
              {isCurrent ? 'Localização atual' : 'Localização fixa'}
            </p>
            <p className="truncate text-xs text-slate-500">Enviada por {senderName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar mapa"
            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="h-72 w-full bg-slate-100 sm:h-80">
          <iframe
            title="Visualização da localização no mapa"
            src={location.osmEmbedUrl}
            className="h-full w-full border-0"
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
          />
        </div>

        <div className="space-y-3 p-4 pb-safe">
          <div>
            {location.label && (
              <p className="text-sm font-bold text-slate-900">{location.label}</p>
            )}
            {location.address && (
              <p className="mt-0.5 text-xs leading-snug text-slate-600">{location.address}</p>
            )}
            <p className="mt-1 font-mono text-[11px] text-slate-500">
              {location.lat.toFixed(6)}, {location.lng.toFixed(6)}
              {location.accuracyMeters ? ` · Precisão ~${location.accuracyMeters} m` : ''}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <a
              href={location.mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-800 transition hover:bg-slate-100"
            >
              <ExternalLink className="h-4 w-4 shrink-0" />
              <span>Abrir no Mapa</span>
            </a>
            <a
              href={location.directionsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-11 items-center justify-center gap-2 rounded-xl bg-[#0E7A34] px-3 text-xs font-bold text-white shadow-sm transition hover:bg-[#0B5D27]"
            >
              <Navigation className="h-4 w-4 shrink-0" />
              <span>Traçar rota</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
