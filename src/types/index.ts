// Re-export Prisma types as needed
export type {
  User,
  Sport,
  Team,
  Player,
  Card,
  PortfolioEntry,
  Transaction,
  Watchlist,
  WatchlistItem,
  MarketSale,
  FlagshipCard,
  PriceSnapshot,
  OpportunitySignal,
  PlayerPerformanceSnapshot,
  ModelSignal,
  SimulatedTrade,
} from '@prisma/client';

// Extended types with relations
export interface PlayerWithRelations {
  id: string;
  name: string;
  position: string | null;
  espnId: string | null;
  isActive: boolean;
  sportId: string;
  teamId: string | null;
  sport: { id: string; name: string };
  team: { id: string; name: string } | null;
}

export interface CardWithRelations {
  id: string;
  playerId: string;
  sportId: string;
  teamId: string | null;
  year: number;
  setName: string;
  cardNumber: string | null;
  parallel: string | null;
  gradeCompany: string | null;
  grade: string | null;
  serialNumber: string | null;
  isFlagship: boolean;
  player: PlayerWithRelations;
  sport: { id: string; name: string };
  team: { id: string; name: string } | null;
}

export interface PortfolioEntryWithRelations {
  id: string;
  userId: string;
  cardId: string;
  playerId: string;
  quantity: number;
  purchasePrice: number;
  purchaseDate: Date | null;
  currentValue: number | null;
  imageUrl: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  card: CardWithRelations;
  player: PlayerWithRelations;
}

export interface WatchlistWithItems {
  id: string;
  userId: string;
  name: string;
  description: string | null;
  type: string;
  createdAt: Date;
  items: WatchlistItemWithPlayer[];
}

export interface WatchlistItemWithPlayer {
  id: string;
  watchlistId: string;
  playerId: string | null;
  notes: string | null;
  targetBuyPrice: number | null;
  riskRating: string | null;
  priority: number;
  targetCards: string | null;
  player: PlayerWithRelations | null;
}

export interface MarketSaleWithRelations {
  id: string;
  cardId: string | null;
  playerId: string;
  source: string;
  price: number;
  saleDate: Date;
  title: string | null;
  url: string | null;
  grade: string | null;
  cardType: string | null;
  createdAt: Date;
  player: PlayerWithRelations;
}

export interface OpportunitySignalWithRelations {
  id: string;
  cardId: string | null;
  playerId: string;
  type: string;
  signal: string;
  description: string;
  spread: number | null;
  confidence: number | null;
  flagshipCardId: string | null;
  createdAt: Date;
  expiresAt: Date | null;
  player: PlayerWithRelations;
  card: CardWithRelations | null;
}

export interface SimulatedTradeWithRelations {
  id: string;
  userId: string;
  playerId: string | null;
  cardType: string | null;
  direction: string;
  entryPrice: number;
  currentPrice: number | null;
  exitPrice: number | null;
  quantity: number;
  status: string;
  openedAt: Date;
  closedAt: Date | null;
  realizedPnl: number | null;
  notes: string | null;
  player: PlayerWithRelations | null;
}

// Portfolio stats
export interface PortfolioStats {
  totalValue: number;
  totalCost: number;
  gainLoss: number;
  gainLossPct: number;
  cardCount: number;
  byPlayer: AllocationItem[];
  bySport: AllocationItem[];
  byGrade: AllocationItem[];
  topHoldings: TopHolding[];
  biggestWinners: TopHolding[];
  biggestLosers: TopHolding[];
}

export interface AllocationItem {
  label: string;
  value: number;
  pct: number;
  color?: string;
}

export interface TopHolding {
  entry: PortfolioEntryWithRelations;
  gainPct: number;
  gainAmount: number;
}

// Chart types
export interface ChartDataPoint {
  date: string;
  value: number;
  cost?: number;
}

// Import types
export interface ImportRow {
  playerName?: string;
  sport?: string;
  team?: string;
  year?: string | number;
  setName?: string;
  parallel?: string;
  grade?: string;
  gradeCompany?: string;
  purchasePrice?: string | number;
  purchaseDate?: string;
  notes?: string;
  [key: string]: string | number | undefined;
}

export interface ColumnMapping {
  csvColumn: string;
  dbField: string;
}

// Player stats (external)
export interface PlayerStats {
  playerId: string;
  sport: string;
  season: string;
  gamesPlayed: number;
  performanceScore: number;
  injuryStatus: string;
  recentTrend: number;
  stats: Record<string, number | string>;
}

export interface ModelSignalResult {
  signal: 'BULLISH' | 'NEUTRAL' | 'BEARISH';
  confidence: number;
  explanation: string;
  suggestedAction: string;
  priceTrend7d: number;
  priceTrend30d: number;
  perfScore: number;
  salesVolume: number;
}
