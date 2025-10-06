import React, { useEffect, useMemo, useRef, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Plus, Folder as FolderIcon, FileText, Upload, ArrowLeft, Loader2, Trash2, Play, Lightbulb, Check, X, BarChart2, Clock, Settings } from "lucide-react";

// ============================
// Helpers & Types
// ============================
function shuffle<T>(arr: T[]): T[] { return [...arr].sort(() => Math.random() - 0.5); }
function sample<T>(arr: T[], n: number): T[] { return shuffle(arr).slice(0, Math.min(n, arr.length)); }
function uid(prefix = "id"): string { return `${prefix}_${Math.random().toString(36).slice(2, 9)}`; }

// Hint generator: paraphrases answer, masks key terms, adds domain cue + lexical hint
function generateHintFromQA(q: string, a: string): string {
  if (!a) return "Relis la notion au programme.";
  const cleanA = a.replace(/[\s\.]+$/g, "");
  const stop = new Set(["le","la","les","un","une","des","du","de","d","et","ou","dans","avec","par","pour","sur","au","aux","en","est","qui","que","dont","à","l","d'","d’"]);
  const words = cleanA.toLowerCase().replace(/[^a-zàâçéèêëîïôûùüÿñæœ\s\-']/gi, " ").split(/\s+/).filter(w => w && !stop.has(w));
  const content = [...words].sort((a,b)=>b.length-a.length).filter(w => w.length>=5);
  const keys = content.slice(0, 2);
  let paraphrase = cleanA;
  for (const k of keys) {
    const re = new RegExp(k.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&"), "ig");
    paraphrase = paraphrase.replace(re, "_____");
  }
  const lettersOnly = (s: string) => (s.normalize("NFD").replace(/[^A-Za-z]/g, ""));
  const firstLetter = lettersOnly(cleanA).slice(0,1).toLowerCase();
  const length = lettersOnly(cleanA).length;
  const qLower = (q||"").toLowerCase();
  const ctx: string[] = [];
  if (qLower.includes("muscle lisse")) ctx.push("muscle lisse");
  if (qLower.includes("muscle") && !qLower.includes("lisse")) ctx.push("muscle strié");
  if (qLower.includes("épithélium")) ctx.push("histologie des épithéliums");
  if (qLower.includes("coagulation") || qLower.includes("hémostase")) ctx.push("hémostase/coagulation");
  if (qLower.includes("jonction")) ctx.push("jonctions cellulaires");

  const guessCategory = () => {
    if (/\b(titine|troponine|calmoduline|myosine|actine)\b/i.test(a)) return "protéine";
    if (/épithélium|urothélium|pseudostratifié/i.test(q)) return "type d’épithélium";
    if (/voie|cascade|thrombine|fibrine/i.test(q)) return "étape/voie fonctionnelle";
    if (/cellule|lymphocyte|neutrophile|monocyte|plasmocyte/i.test(q)) return "type cellulaire";
    return "notion";
  };

  if (words.length <= 4) {
    const cat = guessCategory();
    const contextTxt = ctx.length ? ` liée à ${ctx.join(" / ")}` : "";
    return `Définition reformulée : ${cat}${contextTxt}. Indice lexical : commence par « ${firstLetter} » (${length} lettres).`;
  }
  if (paraphrase === cleanA) {
    const contextTxt = ctx.length ? ` (contexte : ${ctx.join(", ")})` : "";
    return `Définition reformulée${contextTxt} : ${cleanA.replace(/\b(est|sont|c'est|c’est)\b/gi, "→")} (indice : « ${firstLetter} », ${length} lettres).`;
  }
  return `Définition reformulée : ${paraphrase}. Indice lexical : commence par « ${firstLetter} » (${length} lettres).`;
}

type CardQA = { q: string; a: string; hint?: string };
type List = { id: string; name: string; cards: CardQA[] };
type Folder = { id: string; name: string; lists: List[] };

type Result = {
  id: string;
  folderId: string;
  listId: string;
  folderName: string;
  listName: string;
  total: number;
  correct: number;
  startedAt: number; // epoch ms
  endedAt: number;   // epoch ms
  mode: SessionMode;
};

type SessionMode = 'qcm' | 'learn' | 'exam';

type CardStat = {
  seen: number;
  correct: number;
  streak: number;
  ease: number;     // ~2.3 by default
  interval: number; // days
  dueAt: number;    // epoch ms
};

// ============================
// Demo data (acts as simple test cases)
// ============================
const DEMO_CARDS: CardQA[] = [
  { q: "Qu’est-ce qu’un sarcomère ?", a: "L’unité fonctionnelle de contraction située entre deux lignes Z.", hint: generateHintFromQA("Qu’est-ce qu’un sarcomère ?", "L’unité fonctionnelle de contraction située entre deux lignes Z.") },
  { q: "Quelle protéine fixe le Ca2+ dans le muscle lisse ?", a: "La calmoduline.", hint: generateHintFromQA("Quelle protéine fixe le Ca2+ dans le muscle lisse ?", "La calmoduline.") },
  { q: "Épithélium de la trachée ?", a: "Épithélium pseudostratifié cilié avec cellules caliciformes.", hint: generateHintFromQA("Épithélium de la trachée ?", "Épithélium pseudostratifié cilié avec cellules caliciformes.") },
  { q: "Rôle de la titine ?", a: "Maintien de l’alignement des filaments épais et élasticité du sarcomère.", hint: generateHintFromQA("Rôle de la titine ?", "Maintien de l’alignement des filaments épais et élasticité du sarcomère.") },
  { q: "Voie de coagulation la plus rapide ?", a: "La voie extrinsèque.", hint: generateHintFromQA("Voie de coagulation la plus rapide ?", "La voie extrinsèque.") },
  { q: "Protéines des jonctions serrées ?", a: "Occludines et claudines.", hint: generateHintFromQA("Protéines des jonctions serrées ?", "Occludines et claudines.") },
  // Extra test cases covering other topics
  { q: "Neurotransmetteur de la jonction neuromusculaire ?", a: "Acétylcholine (ACh).", hint: generateHintFromQA("Neurotransmetteur de la jonction neuromusculaire ?", "Acétylcholine (ACh).") },
  { q: "Épithélium des alvéoles pulmonaires ?", a: "Épithélium simple pavimenteux.", hint: generateHintFromQA("Épithélium des alvéoles pulmonaires ?", "Épithélium simple pavimenteux.") },
  { q: "Rôle de l’albumine plasmatique ?", a: "Maintien de la pression oncotique et transport de molécules hydrophobes.", hint: generateHintFromQA("Rôle de l’albumine plasmatique ?", "Maintien de la pression oncotique et transport de molécules hydrophobes.") },
];

const DEMO_FOLDER: Folder = {
  id: uid("fld"),
  name: "Démo",
  lists: [{ id: uid("lst"), name: "Mini-pack", cards: DEMO_CARDS }],
};

// ============================
// Storage
// ============================
const STORAGE_KEY = "qcm_library_v1";
const RESULTS_KEY = "qcm_results_v1";
const LIST_STATS_PREFIX = "qcm_list_stats_"; // + listId

function loadLibrary(): Folder[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [DEMO_FOLDER];
    const parsed = JSON.parse(raw) as Folder[];
    if (!Array.isArray(parsed) || parsed.length === 0) return [DEMO_FOLDER];
    return parsed;
  } catch {
    return [DEMO_FOLDER];
  }
}
function saveLibrary(folders: Folder[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(folders));
}
function loadResults(): Result[] {
  try {
    const raw = localStorage.getItem(RESULTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Result[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
function saveResults(results: Result[]) {
  localStorage.setItem(RESULTS_KEY, JSON.stringify(results));
}
function loadListStats(listId: string): Record<number, CardStat> {
  try {
    const raw = localStorage.getItem(LIST_STATS_PREFIX + listId);
    if (!raw) return {};
    return JSON.parse(raw) as Record<number, CardStat>;
  } catch { return {}; }
}
function saveListStats(listId: string, stats: Record<number, CardStat>) {
  localStorage.setItem(LIST_STATS_PREFIX + listId, JSON.stringify(stats));
}

// ============================
// App
// ============================
export default function FlashcardQCMApp() {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [folders, setFolders] = useState<Folder[]>(loadLibrary);
  const [results, setResults] = useState<Result[]>(loadResults);
  const [screen, setScreen] = useState<"home" | "folder" | "quiz" | "results">("home");
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [activeListId, setActiveListId] = useState<string | null>(null);

  // Inline rename states
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingFolderName, setEditingFolderName] = useState<string>("");
  const [editingListId, setEditingListId] = useState<string | null>(null);
  const [editingListName, setEditingListName] = useState<string>("");

  // Quiz/Learn/Exam state
  const [quizCards, setQuizCards] = useState<CardQA[]>([]);
  const [qIndex, setQIndex] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [answered, setAnswered] = useState(false);
  const [score, setScore] = useState(0);
  const [gifUrl, setGifUrl] = useState("");
  const [showHint, setShowHint] = useState(false);
  const [loading, setLoading] = useState(false);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [sessionMode, setSessionMode] = useState<SessionMode>('qcm');

  // Session options (1: configurable amount, no repetition; 2: SRS; Exam options)
  const [configOpenListId, setConfigOpenListId] = useState<string | null>(null);
  const [questionCount, setQuestionCount] = useState<number>(20);
  const [noRepeat, setNoRepeat] = useState<boolean>(true);
  const [srsEnabled, setSrsEnabled] = useState<boolean>(false);
  const [examSecondsPerQuestion, setExamSecondsPerQuestion] = useState<number>(60);
  const [examCountdown, setExamCountdown] = useState<number>(0);
  const [answersRecord, setAnswersRecord] = useState<Array<{q: string; a: string; chosen?: string}>>([]);

  // Persist library & results
  useEffect(() => saveLibrary(folders), [folders]);
  useEffect(() => saveResults(results), [results]);

  // Smoke tests (non-breaking) for parser & state flows
  useEffect(() => {
    try {
      const txt = "Q1 ; A1\nQ2\tA2\n#comment ignoré";
      const parsed = parseFlashcards(txt);
      console.assert(parsed.length === 2 && parsed[0].q === "Q1" && parsed[1].a === "A2", "parseFlashcards basic test failed");
      const hint = generateHintFromQA("Quelle protéine fixe le Ca2+ ?", "Calmoduline");
      console.assert(typeof hint === "string" && hint.length > 0, "hint generation failed");
    } catch (e) {
      console.warn("Smoke tests warning:", e);
    }
  }, []);

  // Helpers to access current folder/list
  const activeFolder = useMemo(() => folders.find(f => f.id === activeFolderId) || null, [folders, activeFolderId]);
  const activeList = useMemo(() => activeFolder?.lists.find(l => l.id === activeListId) || null, [activeFolder, activeListId]);

  // SRS utilities
  const [listStats, setListStats] = useState<Record<number, CardStat>>({});
  useEffect(() => {
    if (activeListId) setListStats(loadListStats(activeListId));
  }, [activeListId]);
  useEffect(() => {
    if (activeListId) saveListStats(activeListId, listStats);
  }, [activeListId, listStats]);

  function getStat(indexInList: number): CardStat {
    const st = listStats[indexInList];
    if (st) return st;
    return { seen: 0, correct: 0, streak: 0, ease: 2.3, interval: 0, dueAt: 0 };
  }
  function setStat(indexInList: number, updater: (s: CardStat)=>CardStat) {
    setListStats(prev => ({ ...prev, [indexInList]: updater(getStat(indexInList)) }));
  }
  function schedule(indexInList: number, success: boolean) {
    setStat(indexInList, (s) => {
      const now = Date.now();
      const ease = Math.max(1.3, s.ease + (success ? 0.1 : -0.2));
      let interval = success ? (s.interval === 0 ? 1 : Math.ceil(s.interval * ease)) : 0;
      const dueAt = success ? now + interval * 24*3600*1000 : now + 6*3600*1000; // if fail: retry in ~6h
      return {
        seen: s.seen + 1,
        correct: s.correct + (success ? 1 : 0),
        streak: success ? s.streak + 1 : 0,
        ease, interval, dueAt
      };
    });
  }

  // Quick helpers from results (coverage = total questions attempted, as before)
  const listAttempts = useMemo(() => {
    const map = new Map<string, number>(); // listId -> total questions attempted
    for (const r of results) {
      map.set(r.listId, (map.get(r.listId) || 0) + r.total);
    }
    return map;
  }, [results]);

  // ============================
  // Actions: Folders & Lists
  // ============================
  function addFolder(name: string) {
    const f: Folder = { id: uid("fld"), name: (name || "Nouveau dossier").trim(), lists: [] };
    setFolders(prev => [...prev, f]);
  }
  function removeFolder(id: string) {
    setFolders(prev => prev.filter(f => f.id !== id));
    if (activeFolderId === id) { setActiveFolderId(null); setScreen("home"); }
  }
  function renameFolder(id: string, name: string) {
    const trimmed = name.trim();
    if (!trimmed) return; // ignore empty
    setFolders(prev => prev.map(f => f.id === id ? { ...f, name: trimmed } : f));
  }

  function addList(folderId: string, name: string, cards: CardQA[]) {
    const list: List = { id: uid("lst"), name: (name || "Nouvelle liste").trim(), cards };
    setFolders(prev => prev.map(f => f.id === folderId ? { ...f, lists: [...f.lists, list] } : f));
  }
  function removeList(folderId: string, listId: string) {
    setFolders(prev => prev.map(f => f.id === folderId ? { ...f, lists: f.lists.filter(l => l.id !== listId) } : f));
  }
  function renameList(folderId: string, listId: string, name: string) {
    const trimmed = name.trim();
    if (!trimmed) return;
    setFolders(prev => prev.map(f => f.id === folderId ? { ...f, lists: f.lists.map(l => l.id === listId ? { ...l, name: trimmed } : l) } : f));
  }

  // ============================
  // Import .txt → Cards
  // ============================
  function parseFlashcards(raw: string): CardQA[] {
    const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith("#"));
    const out: CardQA[] = [];
    for (const line of lines) {
      const parts = line.split(/\s*;\s*|\t/);
      if (parts.length >= 2) {
        const q = parts[0].trim();
        const a = parts.slice(1).join("; ").trim();
        if (q && a) out.push({ q, a, hint: generateHintFromQA(q, a) });
      }
    }
    return out;
  }

  function handleFileToList(e: React.ChangeEvent<HTMLInputElement>, folderId: string, listName: string) {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoading(true);
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? "");
      const cards = parseFlashcards(text);
      if (cards.length === 0) alert("Fichier vide ou format incorrect. Utilise ‘Question ; Réponse’. Une carte par ligne.");
      else addList(folderId, listName, cards);
      setLoading(false);
      e.currentTarget.value = ""; // reset
    };
    reader.readAsText(file);
  }

  // ============================
  // Session building (1,2 + exam)
  // ============================
  function buildDeck(list: List, mode: SessionMode): CardQA[] {
    let pool = [...list.cards];
    // SRS prioritization
    if (srsEnabled) {
      const now = Date.now();
      // Attach index to each card to reach stats
      const scored = pool.map((c, idx) => {
        const st = getStat(idx);
        const overDue = st.dueAt === 0 || st.dueAt <= now;
        const successRate = st.seen ? st.correct / st.seen : 0;
        // Lower score = higher priority
        const score = (overDue ? 0 : 1000) + (successRate * 100) + st.seen; // overdue first, then low success
        return { c, idx, score };
      }).sort((a,b)=>a.score-b.score).map(o=>o.c);
      pool = scored;
    }
    // No repeat in-deck
    if (noRepeat) {
      const set = new Set<string>();
      const unique: CardQA[] = [];
      for (const c of pool) {
        const key = `${c.q}__${c.a}`;
        if (!set.has(key)) { set.add(key); unique.push(c); }
      }
      pool = unique;
    }
    // Size by questionCount (for learn mode, we still pick a subset as a session)
    const n = Math.max(1, Math.min(questionCount, pool.length));
    const base = shuffle(pool).slice(0, n);
    return base;
  }

  function startSession(folderId: string, listId: string, mode: SessionMode) {
    const folder = folders.find(f => f.id === folderId);
    const list = folder?.lists.find(l => l.id === listId);
    if (!list || list.cards.length < 1) { alert("Liste vide."); return; }
    if (list.id !== activeListId) { setActiveListId(list.id); }

    const deck = buildDeck(list, mode);
    setSessionMode(mode);
    setQuizCards(deck);
    setQIndex(0);
    setSelected(null);
    setAnswered(false);
    setScore(0);
    setGifUrl("");
    setShowHint(false);
    setStartedAt(Date.now());
    setAnswersRecord(deck.map(d => ({ q: d.q, a: d.a })));

    if (mode === 'exam') {
      setExamCountdown(deck.length * Math.max(5, examSecondsPerQuestion));
    } else {
      setExamCountdown(0);
    }

    setScreen('quiz');
  }

  // Exam countdown
  useEffect(() => {
    if (screen !== 'quiz' || sessionMode !== 'exam' || examCountdown <= 0) return;
    const t = setInterval(() => setExamCountdown(c => c - 1), 1000);
    return () => clearInterval(t);
  }, [screen, sessionMode, examCountdown]);

  useEffect(() => {
    if (sessionMode === 'exam' && examCountdown === 0 && quizCards.length > 0) {
      // Time's up → finish exam
      finishSession();
    }
  }, [sessionMode, examCountdown]);

  function recordAnswer(choice: string) {
    setAnswersRecord(prev => prev.map((r, i) => i === qIndex ? { ...r, chosen: choice } : r));
  }

  function finishSession() {
    if (!activeFolder || !activeList || !startedAt) { setScreen('folder'); return; }
    const total = quizCards.length;
    const correct = sessionMode === 'exam'
      ? answersRecord.reduce((acc, r) => acc + (r.chosen === r.a ? 1 : 0), 0)
      : score;

    const r: Result = {
      id: uid("res"),
      folderId: activeFolder.id,
      listId: activeList.id,
      folderName: activeFolder.name,
      listName: activeList.name,
      total,
      correct,
      startedAt,
      endedAt: Date.now(),
      mode: sessionMode,
    };
    setResults(prev => [r, ...prev]);
    setScreen("folder");
  }

  // ============================
  // Answering logic
  // ============================
  const current = quizCards[qIndex] || null;
  const choices: string[] = useMemo(() => {
    if (!current) return [];
    const others = quizCards.filter(c => c !== current).map(c => c.a);
    return shuffle([current.a, ...sample(others, 3)]);
  }, [quizCards, current, qIndex]);

  function answer(choice: string) {
    if (!current) return;
    if (sessionMode === 'exam') {
      recordAnswer(choice);
      // no immediate feedback
      if (qIndex < quizCards.length - 1) setQIndex(i => i + 1); else finishSession();
      return;
    }

    // QCM mode (immediate) & Learn mode uses knew/unknown buttons (below), but allow click too
    const ok = choice === current.a;
    setSelected(choice);
    setAnswered(true);
    if (ok) {
      setScore(s => s + 1);
      setGifUrl("https://media.giphy.com/media/111ebonMs90YLu/giphy.gif");
    } else {
      setGifUrl("https://media.giphy.com/media/9Y5BbDSkSTiY8/giphy.gif");
    }

    // SRS update (based on index within original active list)
    if (activeList) {
      const idxInList = activeList.cards.findIndex(c => c.q === current.q && c.a === current.a);
      if (idxInList >= 0) schedule(idxInList, ok);
    }
  }

  function learnMark(success: boolean) {
    if (!current) return;
    // Update stats
    if (activeList) {
      const idxInList = activeList.cards.findIndex(c => c.q === current.q && c.a === current.a);
      if (idxInList >= 0) schedule(idxInList, success);
    }
    if (success) setScore(s => s + 1);
    if (qIndex < quizCards.length - 1) {
      setQIndex(i => i + 1);
    } else {
      finishSession();
    }
  }

  function next() {
    if (qIndex < quizCards.length - 1) {
      setQIndex(i => i + 1);
      setSelected(null);
      setAnswered(false);
      setGifUrl("");
      setShowHint(false);
    } else {
      finishSession();
    }
  }

  // ============================
  // Screens
  // ============================
  function HomeScreen() {
    const [newFolderName, setNewFolderName] = useState("");
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-3xl font-bold">Mes dossiers</h1>
          <div className="flex gap-2">
            <Input placeholder="Nom du dossier (ex. Bio)" value={newFolderName} onChange={(e) => setNewFolderName(e.target.value)} className="w-56" />
            <Button onClick={() => { addFolder(newFolderName || "Nouveau dossier"); setNewFolderName(""); }} className="gap-2"><Plus className="h-4 w-4"/>Créer</Button>
            <Button variant="outline" className="gap-2" onClick={() => setScreen("results")} title="Voir mes résultats"><BarChart2 className="h-4 w-4"/>Résultats</Button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {folders.map(f => (
            <Card key={f.id} className="hover:shadow">
              <CardHeader>
                {editingFolderId === f.id ? (
                  <div className="flex items-center gap-2">
                    <Input
                      autoFocus
                      value={editingFolderName}
                      onChange={(e) => setEditingFolderName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { renameFolder(f.id, editingFolderName || f.name); setEditingFolderId(null); }
                        if (e.key === 'Escape') { setEditingFolderId(null); }
                      }}
                      className="w-full"
                    />
                    <Button size="sm" onClick={() => { renameFolder(f.id, editingFolderName || f.name); setEditingFolderId(null); }} className="gap-1"><Check className="h-4 w-4"/>OK</Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditingFolderId(null)} className="gap-1"><X className="h-4 w-4"/>Annuler</Button>
                  </div>
                ) : (
                  <CardTitle className="flex items-center gap-2"><FolderIcon className="h-5 w-5"/>{f.name}</CardTitle>
                )}
                <CardDescription>{f.lists.length} liste{f.lists.length>1?"s":""}</CardDescription>
              </CardHeader>
              <CardContent className="flex justify-between gap-2">
                <Button onClick={() => { setActiveFolderId(f.id); setScreen("folder"); }} className="gap-2"><FileText className="h-4 w-4"/>Ouvrir</Button>
                {editingFolderId !== f.id ? (
                  <Button variant="ghost" onClick={() => { setEditingFolderId(f.id); setEditingFolderName(f.name); }}>Renommer</Button>
                ) : (
                  <div className="h-9" />
                )}
                <Button variant="destructive" onClick={() => removeFolder(f.id)}><Trash2 className="h-4 w-4"/></Button>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  function FolderScreen({ folder }: { folder: Folder }) {
    const [newListName, setNewListName] = useState("");
    const pasteRef = useRef<HTMLTextAreaElement | null>(null);

    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Button variant="ghost" className="gap-2" onClick={() => setScreen("home")}><ArrowLeft className="h-4 w-4"/>Retour</Button>
            <h2 className="text-2xl font-semibold">{folder.name}</h2>
          </div>
          <div className="flex items-center gap-2">
            <Input placeholder="Nom de la liste (ex. Épithélium)" value={newListName} onChange={(e) => setNewListName(e.target.value)} className="w-64" />
            <input ref={fileRef} type="file" accept=".txt" className="hidden" onChange={(e) => handleFileToList(e, folder.id, newListName || "Nouvelle liste")} />
            <Button variant="outline" className="gap-2" onClick={() => fileRef.current?.click()}><Upload className="h-4 w-4"/>Importer .txt</Button>
            <Button onClick={() => {
              const txt = pasteRef.current?.value || "";
              const cards = parseFlashcards(txt);
              if (cards.length === 0) { alert("Colle des lignes au format ‘Question ; Réponse’. Une par ligne."); return; }
              addList(folder.id, newListName || "Nouvelle liste", cards);
              setNewListName(""); if (pasteRef.current) pasteRef.current.value = "";
            }}>Créer depuis collage</Button>
          </div>
        </div>

        {loading && (
          <Alert>
            <AlertTitle>Import en cours</AlertTitle>
            <AlertDescription className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin"/> Lecture du fichier…</AlertDescription>
          </Alert>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Coller du texte</CardTitle>
              <CardDescription>Format : <code>Question ; Réponse</code> (une carte par ligne)</CardDescription>
            </CardHeader>
            <CardContent>
              <Textarea ref={pasteRef} placeholder={`Ex.\nQu’est-ce que le sang ? ; Tissu liquide assurant transport et protection.\nRôle de la titine ? ; Élasticité et alignement du sarcomère.`} className="min-h-[160px]" />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Listes</CardTitle>
              <CardDescription>Configurer un test, renommer ou supprimer une liste</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {folder.lists.length === 0 && <p className="text-sm text-muted-foreground">Aucune liste pour l’instant.</p>}
              {folder.lists.map((lst, idx) => {
                const attempted = listAttempts.get(lst.id) || 0;
                const coverage = Math.min(100, Math.round((attempted / Math.max(1, lst.cards.length)) * 100));
                const isOpen = configOpenListId === lst.id;
                return (
                  <div key={lst.id} className="rounded-xl border p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        {editingListId === lst.id ? (
                          <div className="flex items-center gap-2">
                            <Input
                              autoFocus
                              value={editingListName}
                              onChange={(e) => setEditingListName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') { renameList(folder.id, lst.id, editingListName || lst.name); setEditingListId(null); }
                                if (e.key === 'Escape') { setEditingListId(null); }
                              }}
                              className="w-64"
                            />
                            <Button size="sm" onClick={() => { renameList(folder.id, lst.id, editingListName || lst.name); setEditingListId(null); }} className="gap-1"><Check className="h-4 w-4"/>OK</Button>
                            <Button size="sm" variant="ghost" onClick={() => setEditingListId(null)} className="gap-1"><X className="h-4 w-4"/>Annuler</Button>
                          </div>
                        ) : (
                          <>
                            <div className="font-medium truncate">{lst.name}</div>
                            <div className="text-xs text-muted-foreground">{lst.cards.length} carte{lst.cards.length>1?"s":""}</div>
                            <div className="mt-2 flex items-center gap-2 text-xs">
                              <span className="inline-flex items-center gap-1"><BarChart2 className="h-3 w-3"/>Couverture : <strong>{coverage}%</strong></span>
                              <span>({attempted}/{lst.cards.length})</span>
                            </div>
                            <Progress className="mt-1 w-56" value={coverage} />
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <Button size="sm" variant="secondary" className="gap-2" onClick={() => { setActiveFolderId(folder.id); setActiveListId(lst.id); setConfigOpenListId(isOpen ? null : lst.id); }}><Settings className="h-4 w-4"/>Configurer</Button>
                        {editingListId !== lst.id ? (
                          <Button size="sm" variant="ghost" onClick={() => { setEditingListId(lst.id); setEditingListName(lst.name); }}>Renommer</Button>
                        ) : (
                          <div className="h-9" />
                        )}
                        <Button size="sm" variant="destructive" onClick={() => removeList(folder.id, lst.id)}><Trash2 className="h-4 w-4"/></Button>
                      </div>
                    </div>

                    {isOpen && (
                      <div className="mt-4 rounded-lg border p-3 bg-slate-50">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label className="text-xs font-medium">Mode</label>
                            <div className="mt-2 flex flex-wrap gap-2">
                              <Button variant={sessionMode==='qcm'?"default":"outline"} size="sm" onClick={()=>setSessionMode('qcm')}>QCM</Button>
                              <Button variant={sessionMode==='learn'?"default":"outline"} size="sm" onClick={()=>setSessionMode('learn')}>Apprentissage</Button>
                              <Button variant={sessionMode==='exam'?"default":"outline"} size="sm" onClick={()=>setSessionMode('exam')}>Examen blanc</Button>
                            </div>
                          </div>
                          <div>
                            <label className="text-xs font-medium">Nombre de questions</label>
                            <div className="mt-2 flex items-center gap-2">
                              <Input type="number" className="w-28" value={questionCount} onChange={(e)=> setQuestionCount(Math.max(1, Math.min(lst.cards.length, Number(e.target.value)||0)))} />
                              <span className="text-xs text-muted-foreground">(max {lst.cards.length})</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <input id={`norep_${idx}`} type="checkbox" checked={noRepeat} onChange={(e)=>setNoRepeat(e.target.checked)} />
                            <label htmlFor={`norep_${idx}`} className="text-sm">Sans répétition</label>
                          </div>
                          <div className="flex items-center gap-2">
                            <input id={`srs_${idx}`} type="checkbox" checked={srsEnabled} onChange={(e)=>setSrsEnabled(e.target.checked)} />
                            <label htmlFor={`srs_${idx}`} className="text-sm">Révision espacée (prioriser cartes dues)</label>
                          </div>
                          {sessionMode==='exam' && (
                            <div className="sm:col-span-2">
                              <label className="text-xs font-medium">Temps par question (secondes)</label>
                              <div className="mt-2 flex items-center gap-2">
                                <Input type="number" className="w-28" value={examSecondsPerQuestion} onChange={(e)=> setExamSecondsPerQuestion(Math.max(5, Number(e.target.value)||60))} />
                                <span className="text-xs text-muted-foreground">total ≈ {Math.round(questionCount*Math.max(5, examSecondsPerQuestion)/60)} min</span>
                              </div>
                            </div>
                          )}
                        </div>
                        <div className="mt-3 flex gap-2">
                          <Button className="gap-2" onClick={()=> startSession(folder.id, lst.id, sessionMode)}><Play className="h-4 w-4"/>Lancer</Button>
                          <Button variant="ghost" onClick={()=> setConfigOpenListId(null)}>Fermer</Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  function ResultsScreen() {
    const rows = useMemo(() => {
      return [...results].sort((a,b)=>b.startedAt - a.startedAt);
    }, [results]);

    const byList = useMemo(() => {
      const map = new Map<string, { folderName: string; listName: string; attempts: number; avg: number; best: number }>();
      for (const r of results) {
        const key = r.listId;
        const entry = map.get(key) || { folderName: r.folderName, listName: r.listName, attempts: 0, avg: 0, best: 0 };
        entry.attempts += 1;
        const pct = Math.round((r.correct / r.total) * 100);
        entry.avg = Math.round(((entry.avg * (entry.attempts - 1)) + pct) / entry.attempts);
        entry.best = Math.max(entry.best, pct);
        map.set(key, entry);
      }
      return Array.from(map.entries());
    }, [results]);

    const clearAll = () => {
      if (confirm("Effacer tout l’historique des résultats ?")) setResults([]);
    };

    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Button variant="ghost" className="gap-2" onClick={() => setScreen("home")}><ArrowLeft className="h-4 w-4"/>Retour</Button>
            <h2 className="text-2xl font-semibold">Mes résultats</h2>
          </div>
          <Button variant="destructive" onClick={clearAll}>Effacer l’historique</Button>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Historique détaillé</CardTitle>
              <CardDescription>Chaque session (mode inclus)</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {rows.length === 0 && <p className="text-sm text-muted-foreground">Aucun résultat pour l’instant.</p>}
              {rows.map(r => {
                const pct = Math.round((r.correct / r.total) * 100);
                const dur = Math.max(1, Math.round((r.endedAt - r.startedAt)/1000));
                return (
                  <div key={r.id} className="rounded-xl border p-3">
                    <div className="flex items-center justify-between">
                      <div className="font-medium">{r.folderName} / {r.listName}</div>
                      <div className="text-sm">{new Date(r.startedAt).toLocaleString()}</div>
                    </div>
                    <div className="mt-2 flex items-center gap-4 text-sm">
                      <span>Mode : <strong>{r.mode === 'qcm' ? 'QCM' : r.mode === 'learn' ? 'Apprentissage' : 'Examen'}</strong></span>
                      <span>Score : <strong>{r.correct}/{r.total}</strong> ({pct}%)</span>
                      <span className="inline-flex items-center gap-1"><Clock className="h-4 w-4"/>{dur}s</span>
                    </div>
                    <Progress className="mt-2" value={pct} />
                  </div>
                );
              })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Par liste (synthèse)</CardTitle>
              <CardDescription>Moyenne et meilleur score</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {byList.length === 0 && <p className="text-sm text-muted-foreground">Pas encore de sessions.</p>}
              {byList.map(([listId, v]) => (
                <div key={listId} className="rounded-xl border p-3">
                  <div className="flex items-center justify-between">
                    <div className="font-medium truncate">{v.folderName} / {v.listName}</div>
                    <div className="text-sm text-muted-foreground">{v.attempts} essai{v.attempts>1?"s":""}</div>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
                    <div>Moyenne : <strong>{v.avg}%</strong></div>
                    <div>Meilleur : <strong>{v.best}%</strong></div>
                  </div>
                  <Progress className="mt-2" value={v.avg} />
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  function QuizScreen() {
    const total = quizCards.length;
    const current = quizCards[qIndex];

    // Prepare options for QCM (not used in learn mode)
    const options = useMemo(() => {
      if (!current) return [] as string[];
      const others = quizCards.filter((c, i) => i !== qIndex).map(c => c.a);
      return shuffle([current.a, ...sample(others, 3)]);
    }, [quizCards, qIndex]);

    // Per-question countdown in Exam mode (global countdown is already ticking)
    const remainingGlobal = sessionMode==='exam' ? examCountdown : 0;

    return (
      <div className="space-y-6">
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={() => setScreen("folder")} className="gap-2"><ArrowLeft className="h-4 w-4"/>Retour au dossier</Button>
          <h2 className="text-2xl font-semibold">{sessionMode==='exam' ? 'Examen blanc' : sessionMode==='learn' ? 'Apprentissage' : 'QCM'} — {activeFolder?.name} / {activeList?.name}</h2>
          {sessionMode==='exam' && (
            <div className="ml-auto text-sm font-medium">Temps restant : {Math.max(0, remainingGlobal)}s</div>
          )}
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Question {qIndex + 1} / {total}</CardTitle>
            <CardDescription>
              <Progress value={((qIndex + (answered && sessionMode!=='exam' ? 1 : 0)) / total) * 100} />
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="text-lg font-medium">{current?.q}</div>

            {sessionMode==='learn' ? (
              // MODE APPRENTISSAGE (6): afficher la réponse puis marquer su/échec
              <>
                <Alert>
                  <AlertTitle>Réponse</AlertTitle>
                  <AlertDescription>{current?.a}</AlertDescription>
                </Alert>
                <div className="flex gap-2">
                  <Button onClick={()=>learnMark(true)}>Je savais</Button>
                  <Button variant="destructive" onClick={()=>learnMark(false)}>Je ne savais pas</Button>
                </div>
              </>
            ) : (
              // QCM & EXAM
              <>
                {sessionMode!=='exam' && !answered && (
                  <div className="grid gap-2 md:grid-cols-2">
                    {options.map((opt, i) => (
                      <Button key={i} variant="outline" className="justify-start h-auto py-3" onClick={() => answer(opt)}>
                        {opt}
                      </Button>
                    ))}
                  </div>
                )}

                {sessionMode==='qcm' && !answered && (
                  <Button variant="ghost" className="gap-2" onClick={() => setShowHint(s => !s)}>
                    <Lightbulb className="h-4 w-4"/>{showHint ? "Masquer l’aide" : "Afficher une aide"}
                  </Button>
                )}
                {sessionMode==='qcm' && !answered && showHint && (
                  <Alert>
                    <AlertTitle>💡 Aide</AlertTitle>
                    <AlertDescription>{current?.hint || generateHintFromQA(current?.q || "", current?.a || "")}</AlertDescription>
                  </Alert>
                )}

                {sessionMode==='qcm' && answered && (
                  <div className="flex flex-col items-center gap-4">
                    <img src={gifUrl} alt="reaction" className="rounded-xl w-48 h-48 object-cover"/>
                    <div className="text-center font-semibold">
                      {selected === current?.a ? "✅ Bonne réponse !" : (
                        <>
                          ❌ Mauvaise réponse. <span className="block">Bonne réponse : <strong>{current?.a}</strong></span>
                        </>
                      )}
                    </div>
                    <Button onClick={next}>{qIndex < total - 1 ? "Question suivante" : `Terminer — Score ${score}/${total}`}</Button>
                  </div>
                )}

                {sessionMode==='exam' && (
                  <div className="grid gap-2 md:grid-cols-2">
                    {options.map((opt, i) => (
                      <Button key={i} variant="outline" className="justify-start h-auto py-3" onClick={() => answer(opt)}>
                        {opt}
                      </Button>
                    ))}
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  // ============================
  // Root render
  // ============================
  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 to-white p-6 flex flex-col">
      <div className="mx-auto max-w-5xl space-y-6 flex-grow">
        {screen === "home" && <HomeScreen />}
        {screen === "folder" && activeFolder && <FolderScreen folder={activeFolder} />}
        {screen === "quiz" && <QuizScreen />}
        {screen === "results" && <ResultsScreen />}
      </div>
      <footer className="mt-10 text-center text-sm text-muted-foreground flex items-center justify-center gap-3 pb-4">
        <div className="flex items-center justify-center w-8 h-8 rounded-full bg-red-600 text-white font-bold text-xs">
          M.M
        </div>
        <span>Créé par <strong>Mattias Michaud</strong></span>
      </footer>
    </div>
  );
}
