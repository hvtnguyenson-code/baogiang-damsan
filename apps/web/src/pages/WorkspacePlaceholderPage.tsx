import { Wrench } from 'lucide-react';

interface Props {
  title: string;
  phase: string;
  description: string;
}

export function WorkspacePlaceholderPage({ title, phase, description }: Props) {
  return (
    <div className="ds-card overflow-hidden max-w-3xl">
      <div className="bg-[#1e293b] text-white px-5 py-3.5 flex items-center gap-2 font-bold text-sm">
        <Wrench className="w-4 h-4 text-[#60a5fa]" />
        <span>{title}</span>
      </div>
      <div className="p-6 space-y-2">
        <div className="inline-block px-2.5 py-1 rounded bg-[#eff6ff] border border-[#2563eb] text-[#1e40af] text-xs font-semibold">
          Sẽ mở khóa ở {phase}
        </div>
        <p className="text-sm text-[#334155] leading-relaxed">{description}</p>
      </div>
    </div>
  );
}
