"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.searchColleges = searchColleges;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const FOCUS_STATES = new Set(['tamil nadu', 'karnataka', 'puducherry']);
function inferInstitutionType(name) {
    const n = name.toLowerCase();
    if (/\b(engineering|technology|technological|institute of tech|polytechnic|iit |nit |iiit|bits )\b/.test(n) &&
        !/\b(polytechnic)\b/.test(n)) {
        return 'Engineering';
    }
    if (/\b(polytechnic)\b/.test(n)) {
        return 'Polytechnic';
    }
    if (/\b(university|deemed|vidyapeeth|viswavidyalaya|vishwavidyapeetham)\b/.test(n)) {
        return 'University';
    }
    if (/\b(arts|science|commerce|degree|first grade|womens|women's|mahila|christian college|loyola|presidency|st\.|madras christian)\b/.test(n)) {
        return 'Arts & Science';
    }
    if (/\b(medical|dental|nursing|pharmacy|ayurveda|homeopathy|physiotherapy|paramedical)\b/.test(n)) {
        return 'Medical & Health';
    }
    if (/\b(education|b\.ed|teacher|physical education)\b/.test(n)) {
        return 'Education';
    }
    if (/\b(management|mba|business school|b-school)\b/.test(n)) {
        return 'Management';
    }
    return 'College';
}
const UPPER_WORDS = new Set([
    'IIT',
    'NIT',
    'IIIT',
    'IIITDM',
    'IISC',
    'BITS',
    'PSG',
    'SRM',
    'VIT',
    'SSN',
    'MIT',
    'CIT',
    'GCT',
    'KCT',
    'SKCET',
    'SKCT',
    'SKASC',
    'CEG',
    'ACT',
    'RMK',
    'RMD',
    'SVCE',
    'LICET',
    'MCC',
    'WCC',
    'SIET',
    'JBAS',
    'RV',
    'RVCE',
    'BMS',
    'BMSCE',
    'BMSIT',
    'MSRIT',
    'PES',
    'DSCE',
    'DSU',
    'NHCE',
    'NMIT',
    'CMRIT',
    'CMR',
    'RNSIT',
    'BNMIT',
    'SJBIT',
    'JSS',
    'AIT',
    'GAT',
    'KLE',
    'SDM',
    'VTU',
    'SJCE',
    'NIE',
    'SIT',
    'BIET',
    'JNNCE',
    'MCE',
    'BEC',
    'TCE',
    'KEC',
    'BIT',
    'KSR',
    'MKCE',
    'PSNA',
    'SASTRA',
    'PMIST',
    'DTU',
    'NSUT',
    'JNU',
    'JMI',
    'LPU',
    'KIIT',
    'COEP',
    'ICT',
    'VJTI',
    'BHU',
    'AMU',
    'DR.',
    'ST.',
    'S.T.',
    'K.L.N.',
    'R.M.K.',
    'R.M.D.',
    'A.V.V.M.',
    'V.O.',
    'D.G.',
    'M.O.P.',
]);
const LOWER_WORDS = new Set(['of', 'and', 'for', 'in', 'the', 'at', 'to', 'by', 'on']);
function formatCollegeName(raw) {
    const trimmed = raw.trim().replace(/\s+/g, ' ');
    // Only reformat if the string is mostly uppercase (common in AISHE)
    const letters = trimmed.replace(/[^a-zA-Z]/g, '');
    const upperCount = trimmed.replace(/[^A-Z]/g, '').length;
    if (letters.length === 0 || upperCount / letters.length < 0.75) {
        return trimmed;
    }
    return trimmed
        .split(' ')
        .map((word, idx) => {
        const upper = word.toUpperCase();
        if (UPPER_WORDS.has(upper))
            return upper;
        if (idx > 0 && LOWER_WORDS.has(word.toLowerCase()))
            return word.toLowerCase();
        if (/^[A-Z]\.([A-Z]\.)+$/.test(upper))
            return upper;
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
        .join(' ');
}
let cachedIndex = null;
function getInstitutionIndex() {
    if (cachedIndex)
        return cachedIndex;
    const dataPath = path_1.default.resolve(__dirname, '../../node_modules/aishe-institutions-list/data/institutions.json');
    const rawJson = fs_1.default.readFileSync(dataPath, 'utf8');
    const rawList = JSON.parse(rawJson);
    cachedIndex = rawList.map((item) => {
        const formattedName = formatCollegeName(item.name);
        const city = (item.district || '').trim();
        const state = (item.state || '').trim();
        return {
            aisheCode: item.aishe_code,
            name: formattedName,
            city,
            state,
            type: inferInstitutionType(formattedName),
            nameLower: formattedName.toLowerCase(),
            cityLower: city.toLowerCase(),
            stateLower: state.toLowerCase(),
            isFocusState: FOCUS_STATES.has(state.toLowerCase()),
        };
    });
    return cachedIndex;
}
function searchColleges(query, limit = 20) {
    const q = query.trim().toLowerCase();
    if (q.length < 2)
        return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    const index = getInstitutionIndex();
    const matches = [];
    for (let i = 0; i < index.length; i++) {
        const item = index[i];
        const allTokensMatch = tokens.every((t) => item.nameLower.includes(t) || item.cityLower.includes(t) || item.stateLower.includes(t));
        if (!allTokensMatch)
            continue;
        let score = 0;
        if (item.nameLower.startsWith(q)) {
            score += 100;
        }
        else if (item.nameLower.includes(q)) {
            score += 60;
        }
        else {
            score += 30;
        }
        if (item.isFocusState) {
            score += 25;
        }
        if (item.type === 'Engineering' || item.type === 'Arts & Science' || item.type === 'University') {
            score += 10;
        }
        matches.push({ item, score });
    }
    matches.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));
    return matches.slice(0, limit).map(({ item }) => ({
        aisheCode: item.aisheCode,
        name: item.name,
        city: item.city,
        state: item.state,
        type: item.type,
    }));
}
//# sourceMappingURL=collegeSearchService.js.map