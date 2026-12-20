// Types shared by the backend and the pages of the assistant.

export type AssistantState = 'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking';

export interface TurnActionDto {
  actionId: string;
  moduleName: string;
  description: string;
  risk: 'read' | 'change' | 'destructive' | 'sensitive';
  status: 'done' | 'confirm' | 'refused' | 'forbidden' | 'invalid' | 'error';
  message: string;
  undoId: string | null;
  open: string | null;
  undone: boolean;
}

export interface TurnDto {
  id: number;
  at: string;
  /** Spoken, typed on the page, or typed in the floating command bar. */
  source: 'voice' | 'text' | 'bar';
  /** What was understood (transcript after the corrections), or typed. */
  heard: string;
  /** What the ear wrote before the corrections (voice only; null when unchanged). */
  rawHeard: string | null;
  /** « commande standardisée », « IA », not understood, or an answer (oui / non). */
  mode: 'command' | 'ai' | 'not-understood' | 'answer' | null;
  /** What the standardised commands found. */
  command: {
    verdict: 'recognised' | 'low-score' | 'ambiguous' | 'missing-params' | 'empty';
    actionId: string | null;
    score: number | null;
    gap: number;
    second: string | null;
    semantic: boolean;
    suggestion: string | null;
  } | null;
  /** Questions asked by the assistant in this turn. */
  questions: number;
  reply: string;
  actions: TurnActionDto[];
  /** A pending question (« Je supprime la tâche … ? ») answered by Oui / Non. */
  pending: {
    kind: 'confirm' | 'open' | 'retry' | 'choose' | 'learn';
    question: string;
    /** The two commands of « Tu voulais dire : … ou … ? » (buttons). */
    options?: string[];
  } | null;
  error: string | null;
  latency: {
    /** Key pressed → microphone ready (ms). */
    micOpenMs: number | null;
    /** Speech to text (ms). */
    transcribeMs: number | null;
    /** Recognition of the commands (ms). */
    matchMs: number | null;
    /** Waiting for the model (ms), AI only. */
    modelMs: number | null;
    /** Text to the end of the answer (ms). */
    thinkMs: number | null;
    /** Text to the first sentence ready (ms). */
    firstSentenceMs: number | null;
    /** Synthesis of the first sentence (ms). */
    voiceMs: number | null;
    /** End of the speech (key released) to the first sound (ms). */
    firstAudioMs: number | null;
    rounds: number;
  };
}

export interface StateEvent {
  state: AssistantState;
  /** Transcript or short text to show in the indicator. */
  text: string | null;
  /** Recording in « tap to start, tap to stop » mode. */
  toggle: boolean;
  /** Listening and the microphone really receives sound (« Parle »). */
  ready: boolean;
  /** The « IA » switch (recalled in the floating indicator). */
  ai: boolean;
}

export interface SpeechEvent {
  turnId: number;
  index: number;
  url: string;
}

export interface StatusDto {
  hardware: {
    ramGb: number;
    threads: number;
    cpu: string;
    gpus: { name: string; vramGb: number | null; nvidia: boolean }[];
  } | null;
  recommendation: { model: string; whisper: string; reason: string } | null;
  ollama: {
    url: string;
    version: string | null;
    installed: { name: string; size: number; parameterSize: string | null }[];
    model: string;
    modelInstalled: boolean;
    capabilities: string[] | null;
    canStart: boolean;
  };
  whisper: { engine: string | null; model: string; modelInstalled: boolean; running: boolean };
  piper: { engine: string | null; voice: string; voiceInstalled: boolean };
  hotkey: {
    available: boolean;
    reason: string | null;
    key: { code: number; label: string } | null;
  };
  /** The written command bar: its key (none = off), single or double press. */
  bar: {
    key: { code: number; label: string } | null;
    mode: 'single' | 'double';
    doubleMs: number;
    speak: boolean;
    /** v0.55.2: the bar key listened to only while the main window is open. */
    onlyWhenOpen: boolean;
    /** Same key as the microphone: how the gestures are told apart. */
    conflict: { warning: boolean; text: string } | null;
  };
  settings: {
    ai: boolean;
    speakReplies: boolean;
    readySound: boolean;
    speed: number;
    /** Effective (setting resolved, « auto » included). */
    directReads: boolean;
    directReplies: 'auto' | 'on' | 'off';
    keepAlive: string;
    commandThreshold: number;
    commandMargin: number;
  };
  commands: { count: number; semantic: boolean; modelInstalled: boolean; modelLabel: string };
  choices: {
    models: { tag: string; label: string; sizeGb: number; memoryGb: number; note: string }[];
    whisper: { id: string; label: string; note: string; size: number }[];
    voices: { id: string; label: string }[];
  };
  installing: { id: string; title: string; progress: number | null; message: string | null }[];
  ready: boolean;
}

// --- Commands page ------------------------------------------------------------

export interface CommandPhraseDto {
  /** Thomas's phrases only (module phrases have none). */
  id: number | null;
  text: string;
  source: 'module' | 'user';
  hidden: boolean;
}

export interface CommandDto {
  id: string;
  moduleId: string;
  moduleName: string;
  description: string;
  risk: 'read' | 'change' | 'destructive' | 'sensitive';
  parameters: { name: string; description: string; required: boolean }[];
  right: { id: string; label: string; granted: boolean } | null;
  phrases: CommandPhraseDto[];
  /** Runs from a phrase (false: disabled for lack of the right). */
  available: boolean;
}

export interface RightDto {
  id: string;
  label: string;
  moduleName: string;
  granted: boolean;
  actions: string[];
}

export interface CommandsDto {
  commands: CommandDto[];
  rights: RightDto[];
  semantic: boolean;
  settings: { threshold: number; margin: number };
}

export interface ConflictDto {
  actionId: string;
  moduleName: string;
  description: string;
  score: number;
  phrase: string;
}

export interface TestDto {
  verdict: 'recognised' | 'low-score' | 'ambiguous' | 'missing-params' | 'empty';
  best: ConflictDto | null;
  second: ConflictDto | null;
  gap: number;
  params: Record<string, unknown> | null;
  suggestion: ConflictDto | null;
  semantic: boolean;
  ms: number;
  settings: { threshold: number; margin: number };
  ranking: (ConflictDto | null)[];
}

export interface PromptDto {
  original: string;
  /** '' = the original. */
  custom: string;
  effective: string;
  /** Lines the app adds after the instructions (date…). */
  auto: string[];
  /** Tools sent to the model (names). */
  tools: string[];
  length: { chars: number; tokens: number; autoTokens: number; toolsTokens: number };
}

// --- Words page -----------------------------------------------------------------

export interface VocabularyDto {
  /** « When the ear writes X, understand Y ». */
  corrections: { id: number; heard: string; replacement: string }[];
  /** English words and words of the trade given to the speech recognition. */
  words: { id: number; word: string }[];
  /** Nicknames by tool (module id) or page (route). */
  nicknames: Record<string, { id: number; nickname: string }[]>;
  tools: { key: string; label: string }[];
  /** What is sent to whisper.cpp with each recording (expected words). */
  expected: string;
}

/** The bar opened or closed (event « bar » of /events). */
export interface BarEvent {
  open: boolean;
}
