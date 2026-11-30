export type ClientType = 'individual' | 'ip' | 'self_employed' | 'legal';

export const CLIENT_TYPES: ReadonlyArray<{ value: ClientType; label: string }> = [
  { value: 'individual', label: 'Физлицо' },
  { value: 'ip', label: 'ИП' },
  { value: 'self_employed', label: 'Самозанятый' },
  { value: 'legal', label: 'Юрлицо' }
];

export function clientType(value: string | null | undefined): ClientType {
  return CLIENT_TYPES.some((item) => item.value === value) ? (value as ClientType) : 'individual';
}

export function clientTypeLabel(value: string | null | undefined): string {
  const type = clientType(value);

  return CLIENT_TYPES.find((item) => item.value === type)?.label ?? CLIENT_TYPES[0].label;
}

type FieldRule = { show: boolean; required?: boolean; label?: string; hint?: string };

export function clientTypeFields(type: ClientType): Record<string, FieldRule> {
  const hidden = { show: false };
  const base: Record<string, FieldRule> = {
    name: { show: true, required: true, label: type === 'legal' ? 'Контактное лицо' : 'ФИО' },
    position: hidden,
    company: hidden,
    inn: hidden,
    city: { show: true },
    address: { show: true },
    phone: { show: true },
    email: { show: true }
  };

  if (type === 'legal') {
    return {
      ...base,
      position: { show: true },
      company: { show: true, required: true, label: 'Название организации' },
      inn: { show: true, required: true, label: 'ИНН организации', hint: '10 цифр' }
    };
  }

  if (type === 'ip') {
    return {
      ...base,
      company: { show: true, label: 'Название ИП' },
      inn: { show: true, required: true, label: 'ИНН ИП', hint: '12 цифр' }
    };
  }

  if (type === 'self_employed') {
    return {
      ...base,
      inn: { show: true, required: true, label: 'ИНН самозанятого', hint: '12 цифр' }
    };
  }

  return base;
}
