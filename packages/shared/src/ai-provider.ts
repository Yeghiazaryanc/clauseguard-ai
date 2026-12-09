import type { Citation, ContractExtractionResult } from './schemas';

export interface PageText {
  pageNumber: number;
  text: string;
}

export interface RagContextChunk {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  pageNumber: number;
  content: string;
  score: number;
}

export interface ChatHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export type RagStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'citations'; citations: Citation[] }
  | {
      type: 'done';
      usage?: {
        inputTokens?: number;
        outputTokens?: number;
      };
    };

export interface AIProvider {
  readonly providerName: 'gemini' | 'openai';
  readonly chatModel: string;
  readonly embeddingModel: string;

  embedBatch(texts: string[]): Promise<number[][]>;

  extractContractRisks(params: {
    documentTitle: string;
    pages: PageText[];
  }): Promise<ContractExtractionResult>;

  streamRagAnswer(params: {
    question: string;
    chunks: RagContextChunk[];
    history?: ChatHistoryMessage[];
  }): AsyncIterable<RagStreamEvent>;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function wrapUntrustedDocumentContent(
  content: string,
  tagName = 'document_content',
): string {
  const safeTag = tagName.replace(/[^a-zA-Z0-9_-]/g, '') || 'document_content';
  const escapedTagPattern = escapeRegExp(safeTag);

  const sanitizedContent = content
    .replace(
      new RegExp(`<\\s*/\\s*${escapedTagPattern}(?=[\\s>/])`, 'gi'),
      `<\\/${safeTag}`,
    )
    .replace(
      new RegExp(`<\\s*${escapedTagPattern}(?=[\\s>/])`, 'gi'),
      `<\\${safeTag}`,
    );

  return `<${safeTag}>\n${sanitizedContent}\n</${safeTag}>`;
}