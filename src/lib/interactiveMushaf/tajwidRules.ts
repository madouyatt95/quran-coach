const aliases: Record<string, string> = {
    ikhfa: 'ikhafa',
    qalaqah: 'qalqalah',
    slnt: 'silent',
    tafkheem: 'tafkhim',
    idgham_no_ghunnah: 'idgham_wo_ghunnah',
    madda_obligatory_mottasel: 'madda_obligatory',
    madda_obligatory_monfasel: 'madda_separated',
};

export function canonicalTajwidRule(rule: string) {
    const key = rule.toLowerCase();
    return aliases[key] ?? key;
}
