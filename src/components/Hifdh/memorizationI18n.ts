import { useState, useCallback } from 'react';
import type { PracticeFinding } from './pronunciationFeedback';

export type MemoryLang = 'fr' | 'en' | 'ar';

const STORAGE_KEY = 'qc-memory-ui-lang-v1';

export function readMemoryLang(): MemoryLang {
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored === 'fr' || stored === 'en' || stored === 'ar') return stored;
    } catch {
        // Ignore storage errors in restricted contexts.
    }
    return 'fr';
}

export function saveMemoryLang(lang: MemoryLang) {
    try {
        localStorage.setItem(STORAGE_KEY, lang);
    } catch {
        // Ignore storage errors.
    }
}

export function useMemoryLang() {
    const [lang, setLangState] = useState<MemoryLang>(readMemoryLang);
    const setLang = useCallback((next: MemoryLang) => {
        saveMemoryLang(next);
        setLangState(next);
    }, []);
    return { lang, setLang, dir: (lang === 'ar' ? 'rtl' : 'ltr') as 'rtl' | 'ltr', copy: MEMORY_COPY[lang] };
}

const ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'] as const;

export function formatNum(n: number | string, lang: MemoryLang): string {
    const raw = String(n);
    if (lang !== 'ar') return raw;
    return raw.replace(/\d/g, d => ARABIC_DIGITS[Number(d)] ?? d);
}

export function formatClock(seconds: number, lang: MemoryLang): string {
    const safe = Math.max(0, Math.floor(seconds));
    const mins = Math.floor(safe / 60);
    const secs = String(safe % 60).padStart(2, '0');
    return formatNum(`${mins}:${secs}`, lang);
}

export interface MemoryCopy {
    backHome: string;
    searchPassage: string;
    tajwidOptions: string;
    moreMenu: string;
    pageLabel: string;
    juzLabel: string;
    hizbLabel: string;
    prevPage: string;
    nextPage: string;
    openModes: string;
    stop: string;
    listeningNow: string;
    hintNextWord: string;
    languageLabel: string;

    // 5 floating modes (exact order from reference video)
    modes: {
        track: string;
        teacher: string;
        hifdh: string;
        exam: string;
        listen: string;
        record: string;
    };

    // Teacher preparation glass sheet
    teacherIntro: {
        title: string;
        description: string;
        canRecite: (surahName: string, ayah: string) => string;
        tapOtherAyah: string;
        preparing: string;
        downloading: (pct?: number) => string;
        openingMic: string;
        startNow: string;
        retry: string;
        unavailable: string;
        close: string;
    };

    // Correction sheet (Lahn & Tajwid variants)
    correction: {
        titleWord: string;
        titleMadd: string;
        titleQalqalah: string;
        titleShadda: string;
        ayahBadge: (ayah: string) => string;
        correctLabel: string;
        heardLabel: string;
        soundLabel: string;
        skip: string;
        replayWord: string;
        replayContext: string;
        retryButton: string;
        promptListen: string;
        promptRepeatPart: string;
        promptRepeatTajwid: string;
        promptRepeatClearer: string;
        promptOpening: string;
        promptChecking: string;
        promptWait: string;
        promptSilent: string;
        qalqalahNotPronounced: (expected: string) => string;
        qalqalahCount: (expected: string) => string;
        maddDuration: (heard: string, expected: string) => string;
        maddCount: (heard: string, expected: string) => string;
        shaddaWeak: string;
        experimentalTag: string;
        wordVerified: string;
    };

    // Error category labels
    errorLabels: {
        cons_sub: string;
        cons_del: string;
        vowel_sub: string;
        vowel_del: string;
        vowel_ins: string;
        short_to_long: string;
        long_to_short: string;
        madd: string;
        gemination: string;
        qalqalah: string;
        word_omitted: string;
        word_incomplete: string;
    };

    // Session summary sheet
    summary: {
        title: string;
        rangeSingle: (surah: string) => string;
        rangeSpan: (fromSurah: string, toSurah: string) => string;
        gradeExcellent: string;
        gradeGood: string;
        gradePractice: string;
        subtitleZeroErrors: string;
        subtitleCorrected: (corrected: string) => string;
        subtitleNeedsWork: (mistakes: string) => string;
        statCorrect: string;
        statCorrected: string;
        statRead: string;
        mostFrequent: string;
        times: (count: string) => string;
        mistakesButton: string;
        remarksCount: (count: string) => string;
        doneButton: string;
        mistakesListTitle: string;
        noMistakes: string;
        backToSummary: string;
        statusCorrected: string;
        statusSkipped: string;
        statusDismissed: string;
        listenWord: string;
        compareVoice: string;
        playingMyVoice: string;
        playingReciter: string;
        iReadItRight: string;
        practiceAgain: string;
        openDashboard: string;
    };

    // Personal recitation tracking dashboard (Profile, Recurring Words, Surahs, Sessions)
    dashboard: {
        buttonLabel: string;
        title: string;
        tabProfile: string;
        tabWords: string;
        tabSurahs: string;
        tabSessions: string;
        emptyTitle: string;
        emptySubtitle: string;
        statSessions: string;
        statWords: string;
        statAccuracy: string;
        statMinutes: string;
        confusionsTitle: string;
        confusionsEmpty: string;
        vowelConfusionsTitle: string;
        strengthsTitle: string;
        strengthsItem: (rule: string, words: string) => string;
        maddGaugeTitle: string;
        maddShort: string;
        maddBalanced: string;
        maddLong: string;
        maddSummary: (shortC: string, longC: string) => string;
        omissionsTitle: string;
        omissionsMemory: string;
        omissionsReading: string;
        omissionsStart: string;
        omissionsMiddle: string;
        omissionsEnd: string;
        wordsEmpty: string;
        wordsCount: (count: string) => string;
        surahsEmpty: string;
        surahStatusReview: string;
        surahStatusLearning: string;
        surahStatusSolid: string;
        surahFragileWords: (count: string) => string;
        surahDueCards: (count: string) => string;
        surahDaysAgo: (days: string) => string;
        surahToday: string;
        surahReviewAction: string;
        sessionsEmpty: string;
        clearAll: string;
        ruleNames: Record<'letter' | 'haraka' | 'word' | 'madd' | 'shadda' | 'qalqalah', string>;
    };

    // More menu & sheets
    menu: {
        title: string;
        player: string;
        appearance: string;
        tajwid: string;
        settings: string;
        layout: string;
        library: string;
        saved: string;
        focus: string;
        revisions: string;
        text: string;
        extraDrills: string;
        duoEcho: string;
        linking: string;
        oralExam: string;
        manualPractice: string;
    };
}

export const MEMORY_COPY: Record<MemoryLang, MemoryCopy> = {
    fr: {
        backHome: 'Retour à l’accueil',
        searchPassage: 'Choisir une sourate ou un verset',
        tajwidOptions: 'Couleurs et règles de Tajwid',
        moreMenu: 'Options du Mushaf',
        pageLabel: 'Page',
        juzLabel: 'Juz',
        hizbLabel: 'Hizb',
        prevPage: 'Page précédente',
        nextPage: 'Page suivante',
        openModes: 'Choisir un mode de récitation',
        stop: 'Arrêter',
        listeningNow: 'Écoute en cours…',
        hintNextWord: 'Mot suivant',
        languageLabel: 'Langue de l’interface',

        modes: {
            track: 'Suivi de lecture',
            teacher: 'Maître Coranique',
            hifdh: 'Révision du Hifdh',
            exam: 'Bilan sans coupure',
            listen: 'Mémorisation par écoute',
            record: 'Enregistrer ma récitation',
        },

        teacherIntro: {
            title: 'Maître Coranique',
            description:
                'À chaque erreur, le suivi s’arrête, affiche le mot et joue la prononciation correcte, puis tu le répètes jusqu’à le prononcer juste. La correction est toujours stricte dans ce mode.',
            canRecite: (surahName, ayah) => `Tu peux réciter ${surahName} à partir du verset (${ayah})`,
            tapOtherAyah: 'Pour commencer d’un autre verset, touche-le une fois puis relance le Maître Coranique.',
            preparing: 'Prépare-toi à réciter…',
            downloading: pct =>
                pct !== undefined ? `Téléchargement du modèle vocal · ${pct} %` : 'Chargement du modèle vocal…',
            openingMic: 'Ouverture du micro…',
            startNow: 'Commencer la récitation',
            retry: 'Réessayer',
            unavailable: 'Le moteur vocal Quran Lab est indisponible sur cet appareil.',
            close: 'Fermer',
        },

        correction: {
            titleWord: 'Corrige le mot',
            titleMadd: 'Prononce le Madd',
            titleQalqalah: 'Prononce la Qalqala',
            titleShadda: 'Prononce la Chadda',
            ayahBadge: ayah => `Verset ${ayah}`,
            correctLabel: 'Correct',
            heardLabel: 'Tu as lu',
            soundLabel: 'Son',
            skip: 'Passer',
            replayWord: 'Réécouter',
            replayContext: 'Passage',
            retryButton: 'Répéter',
            promptListen: 'Écoute la prononciation correcte…',
            promptRepeatPart: 'Relis cette partie du verset',
            promptRepeatTajwid: 'Répète le mot en appliquant la règle complète',
            promptRepeatClearer: 'Répète le mot plus distinctement',
            promptOpening: 'Réouverture du micro…',
            promptChecking: 'Vérification du mot…',
            promptWait: 'Touche « Répéter » pour reprendre la vérification',
            promptSilent: 'Audio indisponible — répète le mot affiché',
            qalqalahNotPronounced: expected => `Qalqala — non prononcée (0 sur ${expected} temps)`,
            qalqalahCount: expected => `0 sur ${expected} temps`,
            maddDuration: (heard, expected) => `Madd — ${heard} sur ${expected} temps`,
            maddCount: (heard, expected) => `${heard} sur ${expected} temps`,
            shaddaWeak: 'Chadda — gémination peu marquée',
            experimentalTag: 'Tajwid',
            wordVerified: 'Mot validé — continue !',
        },

        errorLabels: {
            cons_sub: 'Erreur de lettre (Lahn)',
            cons_del: 'Lettre omise (Lahn)',
            vowel_sub: 'Erreur de voyelle (Lahn)',
            vowel_del: 'Voyelle omise (Lahn)',
            vowel_ins: 'Voyelle ajoutée (Lahn)',
            short_to_long: 'Voyelle allongée',
            long_to_short: 'Allongement raccourci',
            madd: 'Durée du Madd',
            gemination: 'Chadda peu audible',
            qalqalah: 'Qalqala non prononcée',
            word_omitted: 'Mot oublié',
            word_incomplete: 'Mot à vérifier',
        },

        summary: {
            title: 'Bilan de la séance',
            rangeSingle: surah => `Sourate ${surah}`,
            rangeSpan: (fromSurah, toSurah) => `De ${fromSurah} à ${toSurah}`,
            gradeExcellent: 'Bravo — récitation maîtrisée',
            gradeGood: 'Très bien — continue ainsi',
            gradePractice: 'Bon entraînement — à consolider',
            subtitleZeroErrors: 'Aucune erreur détectée sur les mots récités.',
            subtitleCorrected: corrected =>
                `Corrigé sur ${corrected} mot${Number(corrected) > 1 ? 's' : ''}, le reste récité avec maîtrise.`,
            subtitleNeedsWork: mistakes => `${mistakes} point${Number(mistakes) > 1 ? 's' : ''} à consolider lors de la prochaine séance.`,
            statCorrect: 'Corrects',
            statCorrected: 'Corrigés',
            statRead: 'Lus',
            mostFrequent: 'Plus fréquente',
            times: count => `${count} fois`,
            mistakesButton: 'Erreurs',
            remarksCount: count => `${count} remarque${Number(count) > 1 ? 's' : ''}`,
            doneButton: 'Terminer',
            mistakesListTitle: 'Détail des remarques',
            noMistakes: 'Aucune erreur enregistrée durant cette séance.',
            backToSummary: 'Retour au bilan',
            statusCorrected: 'Corrigé',
            statusSkipped: 'Passé',
            statusDismissed: 'Validé par toi',
            listenWord: 'Écouter',
            compareVoice: 'Comparer',
            playingMyVoice: 'Ta voix…',
            playingReciter: 'Récitateur…',
            iReadItRight: 'J’ai bien prononcé',
            practiceAgain: 'Reprendre ici',
            openDashboard: 'Voir mon suivi',
        },

        dashboard: {
            buttonLabel: 'Mon suivi et mes fautes',
            title: 'Suivi & Profil de récitation',
            tabProfile: 'Profil',
            tabWords: 'Mots',
            tabSurahs: 'Sourates',
            tabSessions: 'Séances',
            emptyTitle: 'Aucune séance enregistrée',
            emptySubtitle: 'Lance Maître Coranique, Révision du Hifdh ou Bilan sans coupure pour construire ton profil personnel.',
            statSessions: 'Séances',
            statWords: 'Mots lus',
            statAccuracy: 'Précision',
            statMinutes: 'Minutes',
            confusionsTitle: 'Confusions de lettres récurrentes',
            confusionsEmpty: 'Aucune confusion récurrente détectée pour le moment.',
            vowelConfusionsTitle: 'Confusions de voyelles (Harakât)',
            strengthsTitle: 'Ce qui va bien',
            strengthsItem: (rule, words) => `${rule} · 0 faute sur ${words} mots`,
            maddGaugeTitle: 'Équilibre des durées de Madd',
            maddShort: 'Trop court',
            maddBalanced: 'Équilibré',
            maddLong: 'Trop long',
            maddSummary: (shortC, longC) => `${shortC} raccourci(s) · ${longC} allongé(s)`,
            omissionsTitle: 'Carte des oublis',
            omissionsMemory: 'De mémoire',
            omissionsReading: 'En lisant',
            omissionsStart: 'Début',
            omissionsMiddle: 'Milieu',
            omissionsEnd: 'Fin de verset',
            wordsEmpty: 'Aucun mot fragile recensé — continue ainsi !',
            wordsCount: count => `${count}×`,
            surahsEmpty: 'Récite une sourate pour suivre sa maîtrise et tes priorités de révision.',
            surahStatusReview: 'À réviser',
            surahStatusLearning: 'En cours',
            surahStatusSolid: 'Solide',
            surahFragileWords: count => `${count} mot${Number(count) > 1 ? 's' : ''} à revoir`,
            surahDueCards: count => `${count} verset${Number(count) > 1 ? 's' : ''} dû${Number(count) > 1 ? 's' : ''}`,
            surahDaysAgo: days => `il y a ${days} j`,
            surahToday: 'aujourd’hui',
            surahReviewAction: 'Réviser',
            sessionsEmpty: 'Aucune séance dans l’historique.',
            clearAll: 'Effacer l’historique',
            ruleNames: {
                letter: 'Lettres',
                haraka: 'Voyelles',
                word: 'Omissions',
                madd: 'Madd',
                shadda: 'Chadda',
                qalqalah: 'Qalqala',
            },
        },

        menu: {
            title: 'Mon Mushaf',
            player: 'Lecteur audio',
            appearance: 'Apparence',
            tajwid: 'Tajwid',
            settings: 'Réglages du coach',
            layout: 'Mode Pupitre / Duo',
            library: 'Mes récitations',
            saved: 'Signets et notes',
            focus: 'Minuteur',
            revisions: 'Mes révisions',
            text: 'Texte & phonétique',
            extraDrills: 'Autres exercices',
            duoEcho: 'Duo Écho',
            linking: 'L’Enchaînement',
            oralExam: 'Examen oral',
            manualPractice: 'Entraînement sans micro',
        },
    },

    en: {
        backHome: 'Back to home',
        searchPassage: 'Choose surah or ayah',
        tajwidOptions: 'Tajweed colors & rules',
        moreMenu: 'Mushaf options',
        pageLabel: 'Page',
        juzLabel: 'Juz',
        hizbLabel: 'Hizb',
        prevPage: 'Previous page',
        nextPage: 'Next page',
        openModes: 'Choose recitation mode',
        stop: 'Stop',
        listeningNow: 'Listening…',
        hintNextWord: 'Next word',
        languageLabel: 'Interface language',

        modes: {
            track: 'Read tracking',
            teacher: 'Quran Teacher',
            hifdh: 'Hifdh Review',
            exam: 'Non-stop Exam',
            listen: 'Listen & Memorize',
            record: 'Record my recitation',
        },

        teacherIntro: {
            title: 'Quran Teacher',
            description:
                'On every mistake, tracking pauses, shows the word and plays its correct pronunciation, then you repeat it until you pronounce it accurately. Correction is always strict in this mode.',
            canRecite: (surahName, ayah) => `You can recite ${surahName} starting from ayah (${ayah})`,
            tapOtherAyah: 'To start from another ayah, tap it once then launch Quran Teacher again.',
            preparing: 'Get ready to recite…',
            downloading: pct =>
                pct !== undefined ? `Downloading voice model · ${pct}%` : 'Loading voice model…',
            openingMic: 'Opening microphone…',
            startNow: 'Start reciting',
            retry: 'Try again',
            unavailable: 'Quran Lab voice engine is unavailable on this device.',
            close: 'Close',
        },

        correction: {
            titleWord: 'Correct the word',
            titleMadd: 'Pronounce the Madd',
            titleQalqalah: 'Pronounce Qalqalah',
            titleShadda: 'Pronounce Shaddah',
            ayahBadge: ayah => `Ayah ${ayah}`,
            correctLabel: 'Correct',
            heardLabel: 'You read',
            soundLabel: 'Sound',
            skip: 'Skip',
            replayWord: 'Listen again',
            replayContext: 'Context',
            retryButton: 'Repeat',
            promptListen: 'Listen to the correct pronunciation…',
            promptRepeatPart: 'Re-read this part of the ayah',
            promptRepeatTajwid: 'Repeat the word with the full Tajweed rule',
            promptRepeatClearer: 'Repeat the word more clearly',
            promptOpening: 'Reopening microphone…',
            promptChecking: 'Checking word…',
            promptWait: 'Tap Repeat to verify the word',
            promptSilent: 'Audio unavailable — repeat the highlighted word',
            qalqalahNotPronounced: expected => `Qalqalah — not pronounced (0 of ${expected} counts)`,
            qalqalahCount: expected => `0 of ${expected} counts`,
            maddDuration: (heard, expected) => `Madd — ${heard} of ${expected} counts`,
            maddCount: (heard, expected) => `${heard} of ${expected} counts`,
            shaddaWeak: 'Shaddah — gemination too light',
            experimentalTag: 'Tajweed',
            wordVerified: 'Word verified — keep going!',
        },

        errorLabels: {
            cons_sub: 'Letter mistake (Lahn)',
            cons_del: 'Missing letter (Lahn)',
            vowel_sub: 'Vowel mistake (Lahn)',
            vowel_del: 'Missing vowel (Lahn)',
            vowel_ins: 'Extra vowel (Lahn)',
            short_to_long: 'Over-lengthened vowel',
            long_to_short: 'Shortened vowel',
            madd: 'Madd length',
            gemination: 'Light Shaddah',
            qalqalah: 'Missed Qalqalah',
            word_omitted: 'Omitted word',
            word_incomplete: 'Check this word',
        },

        summary: {
            title: 'Session Summary',
            rangeSingle: surah => `Surah ${surah}`,
            rangeSpan: (fromSurah, toSurah) => `From ${fromSurah} to ${toSurah}`,
            gradeExcellent: 'Well done — fluent recitation',
            gradeGood: 'Great progress — keep going',
            gradePractice: 'Good practice — review flagged spots',
            subtitleZeroErrors: 'No errors detected across the words you recited.',
            subtitleCorrected: corrected =>
                `Corrected on ${corrected} word${Number(corrected) > 1 ? 's' : ''}, the rest recited accurately.`,
            subtitleNeedsWork: mistakes => `${mistakes} spot${Number(mistakes) > 1 ? 's' : ''} to strengthen next session.`,
            statCorrect: 'Correct',
            statCorrected: 'Corrected',
            statRead: 'Read',
            mostFrequent: 'Most frequent',
            times: count => `${count}x`,
            mistakesButton: 'Mistakes',
            remarksCount: count => `${count} note${Number(count) > 1 ? 's' : ''}`,
            doneButton: 'Done',
            mistakesListTitle: 'Session notes',
            noMistakes: 'No mistakes recorded in this session.',
            backToSummary: 'Back to summary',
            statusCorrected: 'Corrected',
            statusSkipped: 'Skipped',
            statusDismissed: 'Marked right',
            listenWord: 'Listen',
            compareVoice: 'Compare',
            playingMyVoice: 'Your voice…',
            playingReciter: 'Reciter…',
            iReadItRight: 'I read it right',
            practiceAgain: 'Resume here',
            openDashboard: 'View progress',
        },

        dashboard: {
            buttonLabel: 'Recitation progress & mistakes',
            title: 'Recitation Profile & Tracking',
            tabProfile: 'Profile',
            tabWords: 'Words',
            tabSurahs: 'Surahs',
            tabSessions: 'Sessions',
            emptyTitle: 'No sessions recorded yet',
            emptySubtitle: 'Start Quran Teacher, Hifdh Review, or Non-stop Exam to build your personal Tajweed profile.',
            statSessions: 'Sessions',
            statWords: 'Words',
            statAccuracy: 'Accuracy',
            statMinutes: 'Minutes',
            confusionsTitle: 'Recurring letter confusions',
            confusionsEmpty: 'No recurring letter confusions so far.',
            vowelConfusionsTitle: 'Vowel confusions (Harakat)',
            strengthsTitle: 'What is going well',
            strengthsItem: (rule, words) => `${rule} · 0 mistakes in ${words} words`,
            maddGaugeTitle: 'Madd length balance',
            maddShort: 'Too short',
            maddBalanced: 'Balanced',
            maddLong: 'Too long',
            maddSummary: (shortC, longC) => `${shortC} shortened · ${longC} lengthened`,
            omissionsTitle: 'Omission map',
            omissionsMemory: 'From memory',
            omissionsReading: 'While reading',
            omissionsStart: 'Start',
            omissionsMiddle: 'Middle',
            omissionsEnd: 'Verse end',
            wordsEmpty: 'No recurring fragile words yet — keep going!',
            wordsCount: count => `${count}×`,
            surahsEmpty: 'Recite any surah to track mastery and revision priority.',
            surahStatusReview: 'Due now',
            surahStatusLearning: 'Learning',
            surahStatusSolid: 'Solid',
            surahFragileWords: count => `${count} word${Number(count) > 1 ? 's' : ''} to review`,
            surahDueCards: count => `${count} due verse${Number(count) > 1 ? 's' : ''}`,
            surahDaysAgo: days => `${days}d ago`,
            surahToday: 'today',
            surahReviewAction: 'Review',
            sessionsEmpty: 'No sessions in history.',
            clearAll: 'Clear history',
            ruleNames: {
                letter: 'Letters',
                haraka: 'Vowels',
                word: 'Omissions',
                madd: 'Madd',
                shadda: 'Shaddah',
                qalqalah: 'Qalqalah',
            },
        },

        menu: {
            title: 'My Mushaf',
            player: 'Audio player',
            appearance: 'Appearance',
            tajwid: 'Tajweed',
            settings: 'Coach settings',
            layout: 'Desk / Duo layout',
            library: 'My recordings',
            saved: 'Bookmarks & notes',
            focus: 'Focus timer',
            revisions: 'Due reviews',
            text: 'Plain text & phonetics',
            extraDrills: 'More exercises',
            duoEcho: 'Echo Duo',
            linking: 'Verse Linking',
            oralExam: 'Oral Exam',
            manualPractice: 'Practice without mic',
        },
    },

    ar: {
        backHome: 'العودة للرئيسية',
        searchPassage: 'اختر سورة أو آية',
        tajwidOptions: 'ألوان وأحكام التجويد',
        moreMenu: 'خيارات المصحف',
        pageLabel: 'الصفحة',
        juzLabel: 'الجزء',
        hizbLabel: 'الحزب',
        prevPage: 'الصفحة السابقة',
        nextPage: 'الصفحة التالية',
        openModes: 'اختر وضع التلاوة',
        stop: 'إيقاف',
        listeningNow: 'جاري الاستماع…',
        hintNextWord: 'الكلمة التالية',
        languageLabel: 'لغة الواجهة',

        modes: {
            track: 'تتبع القراءة',
            teacher: 'المعلم القرآني',
            hifdh: 'مراجعة الحفظ',
            exam: 'اختبار بلا توقف',
            listen: 'الحفظ بالسماع',
            record: 'سجّل تلاوتي',
        },

        teacherIntro: {
            title: 'المعلم القرآني',
            description:
                'عند كل خطأ يتوقف التتبع ويعرض لك الكلمة ويشغّلها بالنطق الصحيح، ثم تعيدها حتى تنطقها صحيحة. التصحيح في هذا الوضع صارم دائمًا',
            canRecite: (surahName, ayah) => `يمكنك قراءة سورة ${surahName} بدء من الآية (${ayah})`,
            tapOtherAyah: 'لتبدء من آية أخرى اضغط مرة عليها، ثم ابدأ المعلم القرآني مرة أخرى',
            preparing: 'استعد للتلاوة…',
            downloading: pct =>
                pct !== undefined ? `تحميل النموذج الصوتي · ${formatNum(pct, 'ar')}٪` : 'جاري تحضير النموذج الصوتي…',
            openingMic: 'جاري فتح الميكروفون…',
            startNow: 'ابدأ التلاوة',
            retry: 'إعادة المحاولة',
            unavailable: 'محرك Quran Lab الصوتي غير متوفر على هذا الجهاز.',
            close: 'إغلاق',
        },

        correction: {
            titleWord: 'صحّح الكلمة',
            titleMadd: 'انطق المدّ',
            titleQalqalah: 'انطق القلقلة',
            titleShadda: 'انطق الشدّة',
            ayahBadge: ayah => `آية ${ayah}`,
            correctLabel: 'الصواب',
            heardLabel: 'قرأتها',
            soundLabel: 'الصوت',
            skip: 'تخطي',
            replayWord: 'إعادة النطق',
            replayContext: 'المقطع',
            retryButton: 'أعد النطق',
            promptListen: 'استمع للنطق الصحيح…',
            promptRepeatPart: 'أعد قراءة هذا الجزء من الآية',
            promptRepeatTajwid: 'أعد الكلمة وانطق الحكم كاملًا',
            promptRepeatClearer: 'أعد الكلمة بصوت أوضح',
            promptOpening: 'إعادة فتح الميكروفون…',
            promptChecking: 'التحقق من النطق…',
            promptWait: 'اضغط «أعد النطق» لاستئناف التصحيح',
            promptSilent: 'تعذر تشغيل الصوت — أعد نطق الكلمة',
            qalqalahNotPronounced: expected => `القلقلة — لم يُنطق (٠ من ${expected} حركات)`,
            qalqalahCount: expected => `٠ من ${expected} حركات`,
            maddDuration: (heard, expected) => `المدّ — ${heard} من ${expected} حركات`,
            maddCount: (heard, expected) => `${heard} من ${expected} حركات`,
            shaddaWeak: 'الشدّة — لم تشدّد بما يكفي',
            experimentalTag: 'تجويد',
            wordVerified: 'أحسنت — واصل التلاوة',
        },

        errorLabels: {
            cons_sub: 'خطأ في الحرف (لحن)',
            cons_del: 'حرف ناقص (لحن)',
            vowel_sub: 'خطأ في الحركة (لحن)',
            vowel_del: 'حركة ناقصة (لحن)',
            vowel_ins: 'حركة زائدة (لحن)',
            short_to_long: 'إطالة الحركة',
            long_to_short: 'قصر المدّ',
            madd: 'مقدار المدّ',
            gemination: 'تشديد ضعيف',
            qalqalah: 'القلقلة — لم يُنطق',
            word_omitted: 'كلمة متروكة',
            word_incomplete: 'راجع هذه الكلمة',
        },

        summary: {
            title: 'ملخص الجلسة',
            rangeSingle: surah => `سورة ${surah}`,
            rangeSpan: (fromSurah, toSurah) => `من سورة ${fromSurah} إلى سورة ${toSurah}`,
            gradeExcellent: 'أحسنت — تلاوة متقنة',
            gradeGood: 'تلاوة جيدة — واصل التدريب',
            gradePractice: 'تدريب جيد — راجع الملاحظات',
            subtitleZeroErrors: 'تلاوة متقنة دون أي ملاحظة.',
            subtitleCorrected: corrected => `صحّحك الكتاب في ${corrected} كلمة، وأتممت الباقي بإتقان.`,
            subtitleNeedsWork: mistakes => `لديك ${mistakes} ملاحظات للمراجعة في الجلسة القادمة.`,
            statCorrect: 'صحيحة',
            statCorrected: 'صُحّحت',
            statRead: 'مقروءة',
            mostFrequent: 'أكثر ما تكرّر',
            times: count => `${count} مرة`,
            mistakesButton: 'الأخطاء',
            remarksCount: count => `${count} ملاحظة`,
            doneButton: 'تم',
            mistakesListTitle: 'تفاصيل الملاحظات',
            noMistakes: 'لم تُسجّل أي أخطاء في هذه الجلسة.',
            backToSummary: 'العودة للملخص',
            statusCorrected: 'صُحّحت',
            statusSkipped: 'تم التخطي',
            statusDismissed: 'اعتُمدت صحيحة',
            listenWord: 'استمع',
            compareVoice: 'قارن صوتي',
            playingMyVoice: 'صوتك…',
            playingReciter: 'القارئ…',
            iReadItRight: 'قرأتها صحيحاً',
            practiceAgain: 'ابدأ من هنا',
            openDashboard: 'عرض المتابعة',
        },

        dashboard: {
            buttonLabel: 'متابعة التلاوة والأخطاء',
            title: 'ملف التلاوة والأخطاء',
            tabProfile: 'الملف',
            tabWords: 'الكلمات',
            tabSurahs: 'السور',
            tabSessions: 'الجلسات',
            emptyTitle: 'لا توجد جلسات مسجلة بعد',
            emptySubtitle: 'ابدأ المعلم القرآني أو مراجعة الحفظ أو الاختبار لبناء ملفك الشخصي.',
            statSessions: 'جلسات',
            statWords: 'كلمات',
            statAccuracy: 'الدقة',
            statMinutes: 'دقائق',
            confusionsTitle: 'التباسات الحروف المتكررة',
            confusionsEmpty: 'لا توجد التباسات متكررة حتى الآن.',
            vowelConfusionsTitle: 'التباسات الحركات',
            strengthsTitle: 'نقاط القوة',
            strengthsItem: (rule, words) => `${rule} · بدون أخطاء في ${words} كلمة`,
            maddGaugeTitle: 'توازن مقادير المدّ',
            maddShort: 'قصير',
            maddBalanced: 'متوازن',
            maddLong: 'طويل',
            maddSummary: (shortC, longC) => `${shortC} قصر · ${longC} إطالة`,
            omissionsTitle: 'خريطة النسيان',
            omissionsMemory: 'من الحفظ',
            omissionsReading: 'من المصحف',
            omissionsStart: 'البداية',
            omissionsMiddle: 'الوسط',
            omissionsEnd: 'نهاية الآية',
            wordsEmpty: 'لا توجد كلمات متكررة الأخطاء — واصل!',
            wordsCount: count => `${count}×`,
            surahsEmpty: 'اتلُ أي سورة لمتابعة إتقانها وأولوية المراجعة.',
            surahStatusReview: 'للمراجعة',
            surahStatusLearning: 'قيد الإتقان',
            surahStatusSolid: 'متقنة',
            surahFragileWords: count => `${count} كلمات للمراجعة`,
            surahDueCards: count => `${count} آيات مستحقة`,
            surahDaysAgo: days => `منذ ${days} أيام`,
            surahToday: 'اليوم',
            surahReviewAction: 'راجع',
            sessionsEmpty: 'لا توجد جلسات في السجل.',
            clearAll: 'مسح السجل',
            ruleNames: {
                letter: 'الحروف',
                haraka: 'الحركات',
                word: 'النسيان',
                madd: 'المدّ',
                shadda: 'الشدّة',
                qalqalah: 'القلقلة',
            },
        },

        menu: {
            title: 'المصحف',
            player: 'إعدادات القارئ',
            appearance: 'مظهر المصحف',
            tajwid: 'التجويد',
            settings: 'إعدادات المعلم',
            layout: 'وضع المنضدة / الشاشتين',
            library: 'تسجيلاتي',
            saved: 'الإشارات والملاحظات',
            focus: 'مؤقت التركيز',
            revisions: 'مراجعاتي',
            text: 'النص والتشكيل',
            extraDrills: 'تدريبات إضافية',
            duoEcho: 'الترديد الثنائي',
            linking: 'ربط الآيات',
            oralExam: 'اختبار شفهي',
            manualPractice: 'تدريب بدون ميكروفون',
        },
    },
};

export function localizedFindingLabel(finding: PracticeFinding, lang: MemoryLang): string {
    const labels = MEMORY_COPY[lang].errorLabels;
    if (finding.kind === 'word') return finding.incomplete ? labels.word_incomplete : labels.word_omitted;
    return labels[finding.check] ?? labels.vowel_sub;
}

export function localizedFindingTitle(finding: PracticeFinding, lang: MemoryLang): string {
    const c = MEMORY_COPY[lang].correction;
    if (finding.kind === 'madd') return c.titleMadd;
    if (finding.kind === 'qalqalah') return c.titleQalqalah;
    if (finding.kind === 'shadda') return c.titleShadda;
    return c.titleWord;
}
