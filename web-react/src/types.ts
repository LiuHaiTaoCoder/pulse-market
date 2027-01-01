export interface Candle {
  open: number
  high: number
  low: number
  close: number
  volume: number
}
export interface Bar extends Candle {
  date: string
}
export interface Quote extends Candle {
  time: string
  prevClose: number
}
export interface Stock {
  code: string
  name: string
  sector: string
  bars: Bar[]
  quote?: Quote
}
export interface News {
  id: string
  time: string
  receivedAt?: string
  title: string
  source: string
  important?: boolean
}
export interface Market {
  mode: 'demo' | 'live' | 'archive'
  archive?: boolean
  stocks: Stock[]
  news: News[]
  warnings?: string[]
}
