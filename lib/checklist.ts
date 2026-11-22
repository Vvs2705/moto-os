// Itens do checklist de entrada da OS: a chave é o nome do campo do formulário E a chave gravada no payload
// (a mesma do PC). Uma lista só para a tela e a server action: antes a tela mandava "combustível" (com acento)
// e a action lia "combustivel", e o combustível nunca era gravado (teste de uso de 2026-11-22).
export const checklistItems = [
  ["combustivel", "Combustível"], ["quilometragem", "Quilometragem"], ["chave", "Chave"], ["retrovisores", "Retrovisores"],
  ["manetes", "Manetes"], ["carenagem", "Carenagem"], ["banco", "Banco"], ["farol", "Farol"], ["setas", "Setas"], ["lanterna", "Lanterna"],
  ["pneus", "Pneus"], ["rodas", "Rodas"], ["escapamento", "Escapamento"], ["placa", "Placa"], ["riscos", "Riscos"], ["trincas", "Trincas"],
] as const satisfies readonly (readonly [string, string])[];

export const checklistKeys: string[] = checklistItems.map(([key]) => key);
