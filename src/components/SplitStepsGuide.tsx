import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  KeyRound,
  Layers,
  ShieldCheck,
} from 'lucide-react';

interface SplitStepsGuideProps {
  title?: string;
  subtitle?: string;
  collapsible?: boolean;
  defaultOpen?: boolean;
  compact?: boolean;
  tone?: 'neutral' | 'amber';
  showAsaasLink?: boolean;
  showAllAccountsNote?: boolean;
}

const SPLIT_STEPS = [
  {
    number: '1',
    title: 'Conta Asaas e Segurança',
    icon: ShieldCheck,
    body: (
      <>
        Tenha a conta/integração <strong>Asaas</strong> configurada e acesse{' '}
        <strong>Integrações &gt; Segurança</strong>.
      </>
    ),
  },
  {
    number: '2',
    title: 'Habilitar Split com código',
    icon: KeyRound,
    body: (
      <>
        Em <strong>Habilitar Split de pagamento</strong>, clique em{' '}
        <strong>Habilitar Split</strong> e confirme com o código do{' '}
        <strong>Token SMS</strong> (ou <strong>Token App</strong>).
      </>
    ),
  },
  {
    number: '3',
    title: 'Etapas do pedido e cobrança',
    icon: CheckCircle2,
    body: (
      <>
        Conclua <strong>Estoque confirmado → Pagamento → Endereço e observação dos volumes</strong>{' '}
        para gerar e acompanhar a cobrança com separação de valores, sem sobrecarregar o
        faturamento do revendedor.
      </>
    ),
  },
];

export const SplitStepsGuide: React.FC<SplitStepsGuideProps> = ({
  title = 'Passo a passo do Split de pagamento',
  subtitle,
  collapsible = true,
  defaultOpen = false,
  compact = false,
  tone = 'neutral',
  showAsaasLink = true,
  showAllAccountsNote = false,
}) => {
  const [open, setOpen] = useState(collapsible ? defaultOpen : true);
  const isExpanded = collapsible ? open : true;

  const containerClasses =
    tone === 'amber'
      ? 'rounded-xl border border-amber-200/90 bg-white/95 text-slate-700'
      : 'rounded-xl border border-slate-200 bg-slate-50/80 text-slate-700';

  const paddingClasses = compact ? 'p-2.5' : 'p-3.5';

  return (
    <div className={containerClasses}>
      {collapsible ? (
        <button
          type="button"
          aria-expanded={isExpanded}
          onClick={() => setOpen((prev) => !prev)}
          className={`flex w-full items-center justify-between gap-2 text-left transition hover:bg-slate-100/60 ${
            compact ? 'px-2.5 py-2 rounded-xl' : 'px-3.5 py-2.5 rounded-xl'
          }`}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Layers
              className={`shrink-0 text-[#0E7A34] ${compact ? 'h-3.5 w-3.5' : 'h-4 w-4'}`}
            />
            <span
              className={`truncate font-bold text-slate-900 ${
                compact ? 'text-[11px]' : 'text-xs'
              }`}
            >
              {title}
            </span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold text-slate-500">
            <span>{isExpanded ? 'Ocultar' : '3 etapas'}</span>
            {isExpanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </span>
        </button>
      ) : (
        <div className={`${paddingClasses} pb-0`}>
          <div className="flex items-center gap-1.5">
            <Layers className="h-4 w-4 shrink-0 text-[#0E7A34]" />
            <p className={`${compact ? 'text-[11px]' : 'text-xs'} font-bold text-slate-900`}>
              {title}
            </p>
          </div>
          {subtitle && (
            <p className={`mt-1 leading-relaxed text-slate-600 ${compact ? 'text-[10px]' : 'text-[11px]'}`}>
              {subtitle}
            </p>
          )}
        </div>
      )}

      {isExpanded && (
        <div
          className={`${paddingClasses} ${collapsible ? 'pt-1 border-t border-slate-200/70' : 'pt-2.5'} space-y-2.5`}
        >
          {collapsible && subtitle && (
            <p className={`leading-relaxed text-slate-600 ${compact ? 'text-[10px]' : 'text-[11px]'}`}>
              {subtitle}
            </p>
          )}

          <ol className="relative space-y-2">
            {SPLIT_STEPS.map((step, index) => {
              const Icon = step.icon;
              const isLast = index === SPLIT_STEPS.length - 1;
              return (
                <li key={step.number} className="relative flex items-start gap-2.5">
                  <div className="relative flex flex-col items-center">
                    <span
                      className={`z-10 flex shrink-0 items-center justify-center rounded-full bg-[#0E7A34] font-mono font-bold text-white ${
                        compact ? 'h-5 w-5 text-[10px]' : 'h-6 w-6 text-[11px]'
                      }`}
                    >
                      {step.number}
                    </span>
                    {!isLast && (
                      <span
                        aria-hidden="true"
                        className="mt-0.5 h-full min-h-[14px] w-px bg-emerald-200"
                      />
                    )}
                  </div>

                  <div className="min-w-0 flex-1 pb-0.5">
                    <div className="flex items-center gap-1">
                      <Icon className="h-3 w-3 shrink-0 text-[#0E7A34]" />
                      <p
                        className={`font-bold text-slate-900 ${
                          compact ? 'text-[11px]' : 'text-xs'
                        }`}
                      >
                        {step.title}
                      </p>
                    </div>
                    <p
                      className={`mt-0.5 leading-relaxed text-slate-600 ${
                        compact ? 'text-[10px]' : 'text-[11px]'
                      }`}
                    >
                      {step.body}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>

          {showAllAccountsNote && (
            <p
              className={`rounded-lg border border-emerald-200/80 bg-emerald-50/70 px-2.5 py-1.5 leading-relaxed text-[#0B5D27] ${
                compact ? 'text-[10px]' : 'text-[11px]'
              }`}
            >
              <strong>Atenção:</strong> todas as contas Asaas envolvidas (emissora, anunciante e
              revendedor) devem estar com o Split habilitado para evitar erros na cobrança.
            </p>
          )}

          {showAsaasLink && (
            <div className="pt-0.5">
              <a
                href="https://www.asaas.com"
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white font-semibold text-[#0D2B3E] transition hover:bg-slate-100 ${
                  compact ? 'h-8 px-2.5 text-[10px]' : 'h-9 px-3 text-[11px]'
                }`}
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Abrir painel do Asaas
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
