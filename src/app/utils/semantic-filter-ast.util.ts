// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import type { AvailabilityFilterScope, UniqueMembership } from '../models/megamek/availability.model';

/**
 * AST-based Semantic Filter Parser with Nested Bracket Support
 * 
 * Syntax:
 *   - Simple filters: field=value, field>value, etc.
 *   - Exclusive filters: field==value
 *   - Grouping: (filter1 filter2) - filters inside are AND'd by default
 *   - Boolean operators: OR, AND (case insensitive)
 *   - Nested groups: ((type=Mek bv>1000) OR (type=Aero bv<1500)) AND (firepower>=50)
 *   - Escape sequences: Use backslash to escape special characters in text search
 *     Escapable: ( ) = > < ! & " ' \
 * 
 * Default behavior:
 *   - Filters at the same level without explicit operator are AND'd together
 *   - OR/AND keywords combine adjacent groups/filters
 * 
 * Examples:
 *   type=Mek bv>1000                    -> type=Mek AND bv>1000 (implicit AND)
 *   faction==Draco*                     -> exclusive faction match with no other factions present
 *   type=Mek OR type=Aero               -> type=Mek OR type=Aero
 *   (type=Mek bv>1000) OR type=Aero     -> (type=Mek AND bv>1000) OR type=Aero
 *   ((a=1) OR (b=2)) AND (c=3)          -> (a=1 OR b=2) AND c=3
 *   Puma \(Adder\)                  -> searches for "Puma (Adder)"
 *   name\=test                          -> searches for literal "name=test"
 */

import type { GameSystem } from '../models/common.model';
import { ADVANCED_FILTERS, type AdvFilterConfig, AdvFilterType, FORMATION_TARGET_FILTER_KEY, getBooleanFilterUnitValue, parseBooleanFilterSemanticValue } from '../services/unit-search-filters.model';
import { type SemanticOperator, type SemanticToken, buildSemanticKeyMap, VIRTUAL_SEMANTIC_KEYS, parseValues, parseValueWithQuantity, type QuantityConstraint } from './semantic-filter.util';
import { normalizeLooseText, wildcardToRegex } from './string.util';
import { usesIndexedDropdownUniverse } from './unit-search-filter-config.util';
import { checkQuantityConstraint as checkQuantityConstraintCore, isEmbeddedApostrophe, unitMatchesRulesRefsSelection } from './unit-search-shared.util';
import { isASDamageSemanticKey, parseASDamageValue } from './as-damage.util';
import {
    compileASSpecialQueries,
    buildIndexedASSpecialSelectionCandidates,
    evaluateASSpecialsFilter,
    type CompiledASSpecialQuery,
    type ParsedASSpecials,
} from './as-special-filter.util';
import type { UnitUuid } from '../services/unit-catalog/unit-catalog.types';

// ============================================================================
// Helpers
// ============================================================================

/** Characters that have special meaning in the lexer and can be escaped with backslash */
const ESCAPABLE_CHARS = new Set(['(', ')', '=', '>', '<', '!', '&', '"', "'", '\\']);

/**
 * Check if position starts an escape sequence (backslash followed by escapable char).
 */
function isEscapeSequence(input: string, pos: number): boolean {
    return input[pos] === '\\' && pos + 1 < input.length && ESCAPABLE_CHARS.has(input[pos + 1]);
}

/**
 * Unescape special characters in text.
 * Converts \X to X for any escapable character (parentheses, operators, quotes, backslash).
 */
export function unescapeText(text: string): string {
    return text.replace(/\\([()=><!'"&\\])/g, '$1');
}

// ============================================================================
// Types
// ============================================================================

/** Token types produced by the lexer */
export type LexTokenType = 
    | 'LPAREN'      // (
    | 'RPAREN'      // )
    | 'OR'          // OR keyword
    | 'AND'         // AND keyword
    | 'FILTER'      // field=value
    | 'TEXT'        // plain text (not a filter)
    | 'EOF';        // end of input

/** A lexer token with position information */
export interface LexToken {
    type: LexTokenType;
    value: string;
    start: number;  // Start position in input
    end: number;    // End position (exclusive)
    // For FILTER tokens, parsed details
    filter?: {
        field: string;
        operator: SemanticOperator;
        values: string[];
        rawValue: string;
    };
}

/** Parse error with position for highlighting */
export interface ParseError {
    message: string;
    start: number;
    end: number;
}

/** AST node types */
export type ASTNodeType = 'group' | 'filter' | 'text';

/** Base AST node */
interface BaseASTNode {
    type: ASTNodeType;
    start: number;
    end: number;
}

/** Filter AST node - represents a single filter expression */
export interface FilterASTNode extends BaseASTNode {
    type: 'filter';
    token: SemanticToken;
}

/** Text AST node - represents plain text (not a filter) */
export interface TextASTNode extends BaseASTNode {
    type: 'text';
    value: string;
}

/** Group AST node - represents a group of nodes combined with AND/OR */
export interface GroupASTNode extends BaseASTNode {
    type: 'group';
    operator: 'AND' | 'OR';
    children: ASTNode[];
}

export type ASTNode = FilterASTNode | TextASTNode | GroupASTNode;

/** Result of parsing with AST and errors */
export interface ParseResult {
    ast: GroupASTNode;      // Root is always a group
    textSearch: string;     // Extracted text portions
    tokens: SemanticToken[]; // Flat filter-token projection consumed by search state.
    errors: ParseError[];
}

// ============================================================================
// Lexer
// ============================================================================

/**
 * Tokenize input into a stream of tokens with position information.
 */
function tokenize(input: string, semanticKeyMap: Map<string, AdvFilterConfig>): LexToken[] {
    const tokens: LexToken[] = [];
    const len = input.length;
    let i = 0;

    while (i < len) {
        const char = input[i];
        
        // Skip whitespace (but track position) - inline check is faster than regex
        if (char === ' ' || char === '\t' || char === '\n' || char === '\r') {
            i++;
            continue;
        }

        // Check for escape sequences - treat as text
        if (isEscapeSequence(input, i)) {
            // This is an escape sequence, will be handled in TEXT collection below
            // Fall through to TEXT parsing
        } else {
            // Check for parentheses (unescaped)
            if (char === '(') {
                tokens.push({ type: 'LPAREN', value: '(', start: i, end: i + 1 });
                i++;
                continue;
            }

            if (char === ')') {
                tokens.push({ type: 'RPAREN', value: ')', start: i, end: i + 1 });
                i++;
                continue;
            }
        }

        // Check for OR/AND keywords (case insensitive, must be followed by space or paren)
        const charUpper = char.toUpperCase();
        if (charUpper === 'O' && i + 1 < len) {
            const nextChar = input[i + 1].toUpperCase();
            if (nextChar === 'R') {
                const afterOr = input[i + 2];
                if (i + 2 >= len || afterOr === ' ' || afterOr === '\t' || afterOr === '\n' || 
                    afterOr === '\r' || afterOr === '(' || afterOr === ')') {
                    tokens.push({ type: 'OR', value: input.slice(i, i + 2), start: i, end: i + 2 });
                    i += 2;
                    continue;
                }
            }
        }
        if (charUpper === 'A' && i + 2 < len) {
            const next2 = input.slice(i + 1, i + 3).toUpperCase();
            if (next2 === 'ND') {
                const afterAnd = input[i + 3];
                if (i + 3 >= len || afterAnd === ' ' || afterAnd === '\t' || afterAnd === '\n' || 
                    afterAnd === '\r' || afterAnd === '(' || afterAnd === ')') {
                    tokens.push({ type: 'AND', value: input.slice(i, i + 3), start: i, end: i + 3 });
                    i += 3;
                    continue;
                }
            }
        }

        // Try to parse a filter expression
        const filterResult = tryParseFilterToken(input, i, semanticKeyMap);
        if (filterResult) {
            tokens.push(filterResult.token);
            i = filterResult.endIndex;
            continue;
        }

        // Otherwise, it's plain text - collect until whitespace, unescaped paren, or end
        // Since we already checked for filters at position i and it failed,
        // we can safely collect all word characters until we hit a boundary
        const textStart = i;
        let textEnd = i;
        let inTextQuote: '"' | "'" | null = null;
        
        while (textEnd < input.length) {
            const char = input[textEnd];
            
            if (inTextQuote) {
                if (char === '\\' && textEnd + 1 < input.length && (input[textEnd + 1] === inTextQuote || input[textEnd + 1] === '\\')) {
                    textEnd += 2;
                    continue;
                }

                if (char === inTextQuote && (char !== '\'' || !isEmbeddedApostrophe(input, textEnd))) {
                    inTextQuote = null;
                }
                textEnd++;
                continue;
            }

            // Handle escape sequences - skip the backslash and include the escaped char
            if (isEscapeSequence(input, textEnd)) {
                textEnd += 2; // Skip both backslash and the escaped char
                continue;
            }

            if (char === '"' || (char === "'" && !isEmbeddedApostrophe(input, textEnd))) {
                inTextQuote = char;
                textEnd++;
                continue;
            }
            
            // Stop at whitespace or unescaped parentheses
            if (char === ' ' || char === '\t' || char === '\n' || char === '\r' || 
                char === '(' || char === ')') break;
            
            textEnd++;
        }

        if (textEnd > textStart) {
            const textValue = input.slice(textStart, textEnd);
            tokens.push({ type: 'TEXT', value: textValue, start: textStart, end: textEnd });
            i = textEnd;
        } else {
            // Single character we couldn't parse - skip it
            i++;
        }
    }

    tokens.push({ type: 'EOF', value: '', start: input.length, end: input.length });
    return tokens;
}

/**
 * Try to parse a filter token at the given position.
 */
function tryParseFilterToken(
    input: string,
    start: number,
    semanticKeyMap: Map<string, AdvFilterConfig>
): { token: LexToken; endIndex: number } | null {
    const len = input.length;
    let i = start;
    
    // Match field name (word characters) - inline check faster than regex
    while (i < len) {
        const code = input.charCodeAt(i);
        // a-z, A-Z, 0-9, or _
        if ((code >= 97 && code <= 122) || (code >= 65 && code <= 90) || 
            (code >= 48 && code <= 57) || code === 95) {
            i++;
        } else {
            break;
        }
    }
    
    if (i === start) return null;
    
    const field = input.slice(start, i).toLowerCase();
    
    // Check if this field exists in our semantic map OR is a virtual key
    const conf = semanticKeyMap.get(field);
    const isVirtual = field in VIRTUAL_SEMANTIC_KEYS;
    
    if (!conf && !isVirtual) return null;
    
    // Match operator
    let operator: SemanticOperator | null = null;
    if (input.slice(i, i + 2) === '!=') {
        operator = '!=';
        i += 2;
    } else if (input.slice(i, i + 2) === '==') {
        operator = '==';
        i += 2;
    } else if (input.slice(i, i + 2) === '&=') {
        operator = '&=';
        i += 2;
    } else if (input.slice(i, i + 2) === '>=') {
        operator = '>=';
        i += 2;
    } else if (input.slice(i, i + 2) === '<=') {
        operator = '<=';
        i += 2;
    } else if (input[i] === '=') {
        operator = '=';
        i += 1;
    } else if (input[i] === ':' && conf?.type === AdvFilterType.BOOLEAN) {
        operator = '=';
        i += 1;
    } else if (input[i] === '>') {
        operator = '>';
        i += 1;
    } else if (input[i] === '<') {
        operator = '<';
        i += 1;
    }
    
    if (!operator) return null;
    
    // Validate operator for filter type
    if (conf && conf.type === AdvFilterType.DROPDOWN) {
        const validDropdownOperators: SemanticOperator[] = ['=', '==', '!=', '&='];
        if (!validDropdownOperators.includes(operator)) {
            return null;
        }
    }

    if (conf && conf.type === AdvFilterType.BOOLEAN) {
        const validBooleanOperators: SemanticOperator[] = ['=', '==', '!='];
        if (!validBooleanOperators.includes(operator)) {
            return null;
        }
    }

    if (operator === '==' && (!conf || conf.numeric || (conf.type !== AdvFilterType.DROPDOWN && conf.type !== AdvFilterType.SEMANTIC && conf.type !== AdvFilterType.BOOLEAN))) {
        return null;
    }
    
    if (operator === '&=' && conf && (conf.numeric || (conf.type !== AdvFilterType.DROPDOWN && conf.type !== AdvFilterType.SEMANTIC))) {
        return null;
    }
    
    // Parse value, respecting quotes
    const valueStart = i;
    let inQuote: '"' | "'" | null = null;
    
    while (i < len) {
        const char = input[i];
        
        if (inQuote) {
            if (char === '\\' && i + 1 < len && (input[i + 1] === inQuote || input[i + 1] === '\\')) {
                i += 2; // Skip escaped character
                continue;
            }
            if (char === inQuote && (char !== '\'' || !isEmbeddedApostrophe(input, i))) {
                inQuote = null;
            }
            i++;
        } else if (char === '"' || (char === "'" && !isEmbeddedApostrophe(input, i))) {
            inQuote = char;
            i++;
        } else if (char === ' ' || char === '\t' || char === '\n' || char === '\r' || 
                   char === '(' || char === ')') {
            // Whitespace or parentheses end the value (unless in quotes)
            break;
        } else {
            i++;
        }
    }
    
    const rawValue = input.slice(valueStart, i);
    
    // Clean the value
    let cleanValue = rawValue;
    const isFullyQuoted = (rawValue.startsWith('"') && rawValue.endsWith('"') && !rawValue.slice(1, -1).includes('"')) ||
        (rawValue.startsWith("'") && rawValue.endsWith("'") && !rawValue.slice(1, -1).includes("'"));
    if (isFullyQuoted) {
        cleanValue = rawValue.slice(1, -1);
    }
    
    const values = (isFullyQuoted ? [cleanValue] : parseValues(cleanValue)).filter(v => v.trim() !== '');
    
    // Skip tokens with no valid values
    if (values.length === 0) {
        return null;
    }
    
    const token: LexToken = {
        type: 'FILTER',
        value: input.slice(start, i),
        start,
        end: i,
        filter: {
            field,
            operator,
            values,
            rawValue
        }
    };
    
    return { token, endIndex: i };
}

// ============================================================================
// Parser
// ============================================================================

/**
 * Parser state for tracking position and errors.
 */
class Parser {
    private tokens: LexToken[];
    private pos: number = 0;
    private errors: ParseError[] = [];
    private input: string;

    constructor(tokens: LexToken[], input: string) {
        this.tokens = tokens;
        this.input = input;
    }

    private current(): LexToken {
        return this.tokens[this.pos] || this.tokens[this.tokens.length - 1];
    }

    private advance(): LexToken {
        const token = this.current();
        if (this.pos < this.tokens.length - 1) {
            this.pos++;
        }
        return token;
    }

    private match(...types: LexTokenType[]): boolean {
        return types.includes(this.current().type);
    }

    private addError(message: string, start: number, end: number): void {
        this.errors.push({ message, start, end });
    }

    /**
     * Parse the entire input and return a ParseResult.
     */
    parse(): ParseResult {
        const children: ASTNode[] = [];
        
        // Parse top-level expressions
        while (!this.match('EOF')) {
            const node = this.parseExpression();
            if (node) {
                children.push(node);
            }
        }

        // Combine children with proper operator precedence
        const ast = this.combineWithOperators(children, 0, this.input.length);
        
        // Extract text search and flat tokens
        const textParts: string[] = [];
        const flatTokens: SemanticToken[] = [];
        this.extractFromAST(ast, textParts, flatTokens);

        return {
            ast,
            textSearch: textParts.join(' ').trim(),
            tokens: flatTokens,
            errors: this.errors
        };
    }

    /**
     * Parse a single expression (group, filter, text, or operator).
     */
    private parseExpression(): ASTNode | null {
        const token = this.current();

        // Handle opening parenthesis - start a group
        if (token.type === 'LPAREN') {
            return this.parseGroup();
        }

        // Handle filter
        if (token.type === 'FILTER') {
            return this.parseFilter();
        }

        // Handle text
        if (token.type === 'TEXT') {
            const textToken = this.advance();
            return {
                type: 'text',
                value: textToken.value,
                start: textToken.start,
                end: textToken.end
            };
        }

        // Handle OR/AND at unexpected position (not between expressions)
        if (token.type === 'OR' || token.type === 'AND') {
            // Skip it and continue - the combineWithOperators will handle these
            this.advance();
            return null;
        }

        // Handle closing parenthesis without matching open
        if (token.type === 'RPAREN') {
            this.addError('Unexpected closing parenthesis', token.start, token.end);
            this.advance();
            return null;
        }

        // Unknown token - skip
        this.advance();
        return null;
    }

    /**
     * Parse a parenthesized group.
     * Returns null for empty groups (they are ignored as if not there).
     */
    private parseGroup(): GroupASTNode | null {
        const openParen = this.advance(); // consume '('
        const groupStart = openParen.start;
        const children: ASTNode[] = [];

        // Parse expressions until we hit ')' or EOF
        while (!this.match('RPAREN', 'EOF')) {
            const node = this.parseExpression();
            if (node) {
                children.push(node);
            }
        }

        let groupEnd: number;
        if (this.match('RPAREN')) {
            const closeParen = this.advance();
            groupEnd = closeParen.end;
        } else {
            // Missing closing parenthesis
            this.addError('Missing closing parenthesis', groupStart, groupStart + 1);
            groupEnd = this.current().end;
        }

        // Empty groups are ignored (return null as if they weren't there)
        if (children.length === 0) {
            return null;
        }

        return this.combineWithOperators(children, groupStart, groupEnd);
    }

    /**
     * Parse a filter token into an AST node.
     */
    private parseFilter(): FilterASTNode | null {
        const token = this.advance();
        
        if (!token.filter) {
            return null;
        }

        const semanticToken: SemanticToken = {
            field: token.filter.field,
            operator: token.filter.operator,
            values: token.filter.values,
            rawText: token.value
        };

        return {
            type: 'filter',
            token: semanticToken,
            start: token.start,
            end: token.end
        };
    }

    /**
     * Combine a list of nodes with OR/AND operators.
     * Handles operator precedence: AND binds tighter than OR.
     */
    private combineWithOperators(nodes: ASTNode[], groupStart: number, groupEnd: number): GroupASTNode {
        if (nodes.length === 0) {
            return { type: 'group', operator: 'AND', children: [], start: groupStart, end: groupEnd };
        }

        // Find OR operators in the token stream within this range
        const orPositions: number[] = [];
        for (let i = 0; i < this.tokens.length; i++) {
            const t = this.tokens[i];
            if (t.type === 'OR' && t.start >= groupStart && t.end <= groupEnd) {
                orPositions.push(t.start);
            }
        }

        // If no OR operators, everything is AND'd together
        if (orPositions.length === 0) {
            return {
                type: 'group',
                operator: 'AND',
                children: nodes,
                start: groupStart,
                end: groupEnd
            };
        }

        // Split nodes by OR positions
        const orGroups: ASTNode[][] = [];
        let currentGroup: ASTNode[] = [];

        for (const node of nodes) {
            // Check if there's an OR between the last node and this one
            const lastEnd = currentGroup.length > 0 
                ? currentGroup[currentGroup.length - 1].end 
                : groupStart;
            
            const hasOrBetween = orPositions.some(pos => pos > lastEnd && pos < node.start);
            
            if (hasOrBetween && currentGroup.length > 0) {
                orGroups.push(currentGroup);
                currentGroup = [];
            }
            
            currentGroup.push(node);
        }
        
        if (currentGroup.length > 0) {
            orGroups.push(currentGroup);
        }

        // If only one group, return as AND group
        if (orGroups.length === 1) {
            return {
                type: 'group',
                operator: 'AND',
                children: orGroups[0],
                start: groupStart,
                end: groupEnd
            };
        }

        // Create AND groups for each segment, then combine with OR
        const andGroups: ASTNode[] = orGroups.map(group => {
            if (group.length === 1) {
                return group[0];
            }
            const start = group[0].start;
            const end = group[group.length - 1].end;
            return {
                type: 'group' as const,
                operator: 'AND' as const,
                children: group,
                start,
                end
            };
        });

        return {
            type: 'group',
            operator: 'OR',
            children: andGroups,
            start: groupStart,
            end: groupEnd
        };
    }

    /**
     * Extract text parts and flat filter tokens from AST.
     */
    private extractFromAST(node: ASTNode, textParts: string[], tokens: SemanticToken[]): void {
        if (node.type === 'text') {
            // Unescape escape sequences for the actual text search
            textParts.push(unescapeText(node.value));
        } else if (node.type === 'filter') {
            tokens.push(node.token);
        } else if (node.type === 'group') {
            for (const child of node.children) {
                this.extractFromAST(child, textParts, tokens);
            }
        }
    }

}

// ============================================================================
// Public API
// ============================================================================

/**
 * Parse semantic query with support for nested brackets and boolean operators.
 * Returns an AST along with errors for validation display.
 * Optionally returns the lexer tokens for reuse.
 */
export function parseSemanticQueryAST(input: string, gameSystem: GameSystem, returnLexTokens?: false): ParseResult;
export function parseSemanticQueryAST(input: string, gameSystem: GameSystem, returnLexTokens: true): ParseResult & { lexTokens: LexToken[] };
export function parseSemanticQueryAST(input: string, gameSystem: GameSystem, returnLexTokens = false): ParseResult & { lexTokens?: LexToken[] } {
    const semanticKeyMap = buildSemanticKeyMap(gameSystem);
    const lexTokens = tokenize(input, semanticKeyMap);
    const parser = new Parser(lexTokens, input);
    const result = parser.parse();
    if (returnLexTokens) {
        return { ...result, lexTokens };
    }
    return result;
}

function emptyTrueGroup(start: number, end: number): GroupASTNode {
    return { type: 'group', operator: 'AND', start, end, children: [] };
}

function stripSemanticFieldNode(node: ASTNode, fields: ReadonlySet<string>): { node: ASTNode; alwaysTrue: boolean } {
    if (node.type === 'filter') {
        return fields.has(node.token.field)
            ? { node: emptyTrueGroup(node.start, node.end), alwaysTrue: true }
            : { node, alwaysTrue: false };
    }

    if (node.type !== 'group') {
        return { node, alwaysTrue: false };
    }

    const strippedChildren = node.children.map(child => stripSemanticFieldNode(child, fields));
    if (node.operator === 'OR' && strippedChildren.some(child => child.alwaysTrue)) {
        return { node: emptyTrueGroup(node.start, node.end), alwaysTrue: true };
    }

    const children = strippedChildren
        .filter(child => !child.alwaysTrue)
        .map(child => child.node);

    if (children.length === 0) {
        return { node: emptyTrueGroup(node.start, node.end), alwaysTrue: true };
    }

    return {
        node: { ...node, children },
        alwaysTrue: false,
    };
}

export function stripSemanticFieldsFromParseResult(parsed: ParseResult, fields: ReadonlySet<string>): ParseResult {
    if (fields.size === 0) {
        return parsed;
    }

    const strippedRoot = stripSemanticFieldNode(parsed.ast, fields).node;
    const ast = strippedRoot.type === 'group'
        ? strippedRoot
        : { type: 'group', operator: 'AND', start: strippedRoot.start, end: strippedRoot.end, children: [strippedRoot] } as GroupASTNode;

    return {
        ...parsed,
        ast,
        tokens: parsed.tokens.filter(token => !fields.has(token.field)),
    };
}

/** Token type for syntax highlighting */
export type HighlightTokenType = 'key' | 'operator' | 'value' | 'keyword' | 'paren' | 'text' | 'error' | 'whitespace' | 'rangeoperator' | 'qtyseparator' | 'suboperator';

/** Token for syntax highlighting with position info */
export interface HighlightToken {
    type: HighlightTokenType;
    value: string;
    start: number;
    end: number;
    errorMessage?: string;
}

/**
 * Tokenize the value part of a filter for sub-components.
 * Handles:
 * - Range operator: `-` in `100-200`
 * - Qty separator: `:` in `AC/2:>=2`
 * - Sub-operator: `>=`, `>`, `<=`, `<` after `:` in quantity expressions
 */
function tokenizeValuePart(input: string, start: number, end: number, tokens: HighlightToken[]): void {
    const valueStr = input.slice(start, end);
    
    // Check for qty separator `:` pattern (e.g., "AC/2:>=2" or "PPC:3")
    const qtySepIndex = valueStr.lastIndexOf(':');
    if (qtySepIndex > 0 && qtySepIndex < valueStr.length - 1) {
        // Has qty separator - split into item name, separator, and qty expression
        const itemPart = valueStr.slice(0, qtySepIndex);
        const qtyPart = valueStr.slice(qtySepIndex + 1);
        
        // Item name (may contain ranges itself, but typically just the name)
        tokens.push({
            type: 'value',
            value: itemPart,
            start: start,
            end: start + qtySepIndex
        });
        
        // Qty separator
        tokens.push({
            type: 'qtyseparator',
            value: ':',
            start: start + qtySepIndex,
            end: start + qtySepIndex + 1
        });
        
        // Qty expression - check for sub-operator
        const qtyStart = start + qtySepIndex + 1;
        const subOpMatch = qtyPart.match(/^(>=|<=|>|<)/);
        if (subOpMatch) {
            tokens.push({
                type: 'suboperator',
                value: subOpMatch[0],
                start: qtyStart,
                end: qtyStart + subOpMatch[0].length
            });
            if (qtyPart.length > subOpMatch[0].length) {
                tokens.push({
                    type: 'value',
                    value: qtyPart.slice(subOpMatch[0].length),
                    start: qtyStart + subOpMatch[0].length,
                    end: end
                });
            }
        } else {
            tokens.push({
                type: 'value',
                value: qtyPart,
                start: qtyStart,
                end: end
            });
        }
        return;
    }
    
    // Check for range operator `-` or `~` pattern (e.g., "100-200" or "100~200")
    // Must have digits on both sides to be a range (not negative number or text with hyphen)
    const rangeMatch = valueStr.match(/^(\d+)([-~])(\d+)$/);
    if (rangeMatch) {
        const separatorPos = rangeMatch[1].length;
        const separator = rangeMatch[2];
        // First number
        tokens.push({
            type: 'value',
            value: rangeMatch[1],
            start: start,
            end: start + separatorPos
        });
        // Range operator
        tokens.push({
            type: 'rangeoperator',
            value: separator,
            start: start + separatorPos,
            end: start + separatorPos + 1
        });
        // Second number
        tokens.push({
            type: 'value',
            value: rangeMatch[3],
            start: start + separatorPos + 1,
            end: end
        });
        return;
    }
    
    // Default: entire value as single token
    tokens.push({
        type: 'value',
        value: valueStr,
        start: start,
        end: end
    });
}

/**
 * Tokenize input for syntax highlighting.
 * Returns tokens covering the entire input string (including whitespace).
 * Includes error detection for invalid syntax.
 */
export function tokenizeForHighlight(input: string, gameSystem: GameSystem): HighlightToken[] {
    if (!input) return [];
    
    // Parse with lexer tokens returned to avoid double tokenization
    const result = parseSemanticQueryAST(input, gameSystem, true);
    const lexTokens = result.lexTokens;
    const errors = result.errors;
    
    // Build error range lookup
    const errorRanges = errors.map(e => ({ start: e.start, end: e.end, message: e.message }));
    
    const highlightTokens: HighlightToken[] = [];
    let pos = 0;
    
    for (const token of lexTokens) {
        if (token.type === 'EOF') break;
        
        // Add whitespace between tokens
        if (token.start > pos) {
            highlightTokens.push({
                type: 'whitespace',
                value: input.slice(pos, token.start),
                start: pos,
                end: token.start
            });
        }
        
        // Check if this token overlaps with an error
        const overlappingError = errorRanges.find(e => 
            e.start < token.end && e.end > token.start
        );
        
        if (overlappingError) {
            // Mark entire token as error
            highlightTokens.push({
                type: 'error',
                value: token.value,
                start: token.start,
                end: token.end,
                errorMessage: overlappingError.message
            });
        } else if (token.type === 'FILTER' && token.filter) {
            // Split filter into key, operator, value
            const field = token.filter.field;
            const op = token.filter.operator;
            const opStart = token.start + field.length;
            const valueStart = opStart + op.length;
            
            highlightTokens.push({
                type: 'key',
                value: input.slice(token.start, opStart),
                start: token.start,
                end: opStart
            });
            highlightTokens.push({
                type: 'operator',
                value: op,
                start: opStart,
                end: valueStart
            });
            if (valueStart < token.end) {
                // Parse value part for sub-components (ranges, qty separator, sub-operators)
                tokenizeValuePart(input, valueStart, token.end, highlightTokens);
            }
        } else if (token.type === 'OR' || token.type === 'AND') {
            highlightTokens.push({
                type: 'keyword',
                value: token.value,
                start: token.start,
                end: token.end
            });
        } else if (token.type === 'LPAREN' || token.type === 'RPAREN') {
            highlightTokens.push({
                type: 'paren',
                value: token.value,
                start: token.start,
                end: token.end
            });
        } else {
            // TEXT token
            highlightTokens.push({
                type: 'text',
                value: token.value,
                start: token.start,
                end: token.end
            });
        }
        
        pos = token.end;
    }
    
    // Add any trailing whitespace
    if (pos < input.length) {
        highlightTokens.push({
            type: 'whitespace',
            value: input.slice(pos),
            start: pos,
            end: input.length
        });
    }
    
    return highlightTokens;
}

/**
 * Check if AST contains any OR operators (needs special evaluation).
 */
export function hasOrOperators(ast: GroupASTNode): boolean {
    if (ast.operator === 'OR') return true;
    for (const child of ast.children) {
        if (child.type === 'group' && hasOrOperators(child)) {
            return true;
        }
    }
    return false;
}

/**
 * Check if the query uses nested brackets (has groups with groups inside).
 */
export function hasNestedGroups(ast: GroupASTNode): boolean {
    for (const child of ast.children) {
        if (child.type === 'group') {
            // Has a nested group
            if (child.children.some(c => c.type === 'group')) {
                return true;
            }
            if (hasNestedGroups(child)) {
                return true;
            }
        }
    }
    return false;
}

/**
 * Check if the query is too complex to represent in flat UI filters.
 * Complex queries include: OR operators, nested brackets, etc.
 */
export function isComplexQuery(ast: GroupASTNode): boolean {
    return hasOrOperators(ast) || hasNestedGroups(ast);
}

// ============================================================================
// AST Evaluator
// ============================================================================

/**
 * Context for evaluating filters against a unit.
 * Contains helper functions for getting property values.
 */
export interface EvaluatorContext<TUnit extends object = object> {
    /** Get a property value from a unit by key path (e.g., 'as.PV', 'bv') */
    getProperty: (unit: TUnit, key: string) => unknown;
    /** Get the unit UUID used by indexed candidate postings. */
    getUnitId: (unit: TUnit) => UnitUuid;
    /** Get adjusted BV for a unit (with pilot skill modifiers) */
    getAdjustedBV?: (unit: TUnit) => number;
    /** Get adjusted PV for a unit (with pilot skill modifiers) */
    getAdjustedPV?: (unit: TUnit) => number;
    /** Current game system */
    gameSystem: GameSystem;
    /** Match text against a unit's searchable text (chassis, model, etc.) */
    matchesText?: (unit: TUnit, text: string) => boolean;
    /** Get item counts for a countable filter (e.g., equipment). Returns name -> count mapping. */
    getCountableValues?: (unit: TUnit, filterKey: string) => Map<string, number> | null;
    getCountableAliases?: (unit: TUnit, filterKey: string) => ReadonlyMap<string, string> | undefined;
    /** Check if a unit belongs to a specific era (external filter) */
    unitBelongsToEra?: (unit: TUnit, eraName: string, scope?: AvailabilityFilterScope) => boolean;
    /** Check if a unit belongs to a specific faction (external filter) */
    unitBelongsToFaction?: (unit: TUnit, factionName: string, eraNames?: readonly string[]) => boolean;
    /** A shared Unique condition can constrain several branches to one tagged membership. */
    getUniqueMemberships?: (unit: TUnit, scope?: AvailabilityFilterScope) => readonly UniqueMembership[];
    /** Check if a unit matches a MegaMek availability source (requisition or salvage). */
    unitMatchesAvailabilityFrom?: (unit: TUnit, availabilityFromName: string, scope?: AvailabilityFilterScope) => boolean;
    /** Check if a unit matches a MegaMek availability rarity in the active scope. */
    unitMatchesAvailabilityRarity?: (unit: TUnit, rarityName: string, scope?: AvailabilityFilterScope) => boolean;
    /** Get all era names (for wildcard expansion) */
    getAllEraNames?: () => string[];
    /** Get all faction names (for wildcard expansion) */
    getAllFactionNames?: () => string[];
    /** Get all availability source names (for wildcard expansion). */
    getAllAvailabilityFromNames?: () => string[];
    /** Get all availability rarity names (for wildcard expansion). */
    getAllAvailabilityRarityNames?: () => string[];
    /** Check if a unit belongs to a specific force pack (external filter) */
    unitBelongsToForcePack?: (unit: TUnit, packName: string) => boolean;
    /** Get all force pack names (for wildcard expansion) */
    getAllForcePackNames?: () => string[];
    /** Check if adding a unit would preserve a target formation search. */
    unitMatchesFormationTarget?: (unit: TUnit, formationName: string) => boolean;
    /** Get all formation target names (for wildcard expansion). */
    getAllFormationNames?: () => string[];
    /** 
     * Get AS movement values filtered by active motive selection.
     * Returns array of movement values to check for range filtering.
     * If motive filter is active, returns only values for selected modes.
     * If no motive filter, returns all movement values.
     */
    getASMovementValues?: (unit: TUnit) => number[];
    /**
     * Get display/alternative name for a value in a given filter.
     * Allows matching by both the stored key and its display name.
     * For example, source filter: key "TR:3050" -> display "Technical Readout: 3050"
     * @param filterKey The filter key (e.g., 'source')
     * @param value The stored value to look up
     * @returns The display name, or undefined if no lookup exists
     */
    getDisplayName?: (filterKey: string, value: string) => string | undefined;
    /** Get indexed unit UUIDs for an exact stored filter value. */
    getIndexedUnitIds?: (filterKey: string, value: string, scope?: AvailabilityFilterScope) => ReadonlySet<UnitUuid> | undefined;
    /** Get all stored values available in an index for a filter key. */
    getIndexedFilterValues?: (filterKey: string) => readonly string[];
    /** Get pre-parsed Alpha Strike special tuples for a unit. */
    getIndexedASSpecials?: (unitUuid: UnitUuid) => ParsedASSpecials | undefined;
}

type ParsedRangeValue =
    | { type: 'range'; min: number; max: number }
    | { type: 'single'; num: number };

const RANGE_VALUE_PATTERN = /^(-?\d+(?:\.\d+)?)[-~](-?\d+(?:\.\d+)?)$/;
const AS_DAMAGE_RANGE_VALUE_PATTERN = /^(0\*|-?\d+(?:\.\d+)?)[-~](0\*|-?\d+(?:\.\d+)?)$/i;
const FILTER_CONFIGS_BY_SEMANTIC_KEY = new Map<string, AdvFilterConfig[]>();
const sortedFilterConfigsCache = new WeakMap<object, Map<string, readonly AdvFilterConfig[]>>();
const parsedRangeValuesCache = new WeakMap<SemanticToken, ParsedRangeValue[]>();
const parsedQuantityValuesCache = new WeakMap<readonly string[], ReturnType<typeof parseValueWithQuantity>[]>();
const compiledASSpecialQueriesCache = new WeakMap<readonly string[], readonly CompiledASSpecialQuery[]>();

for (const filterConfig of ADVANCED_FILTERS) {
    const semanticKey = (filterConfig.semanticKey || filterConfig.key).toLowerCase();
    const matchingConfigs = FILTER_CONFIGS_BY_SEMANTIC_KEY.get(semanticKey);
    if (matchingConfigs) {
        matchingConfigs.push(filterConfig);
    } else {
        FILTER_CONFIGS_BY_SEMANTIC_KEY.set(semanticKey, [filterConfig]);
    }
}

function getSortedFilterConfigs<TUnit extends object>(context: EvaluatorContext<TUnit>, semanticKey: string): readonly AdvFilterConfig[] {
    semanticKey = semanticKey.toLowerCase();
    let contextCache = sortedFilterConfigsCache.get(context);
    if (!contextCache) {
        contextCache = new Map<string, readonly AdvFilterConfig[]>();
        sortedFilterConfigsCache.set(context, contextCache);
    }

    const cached = contextCache.get(semanticKey);
    if (cached) {
        return cached;
    }

    const matchingFilters = FILTER_CONFIGS_BY_SEMANTIC_KEY.get(semanticKey) ?? [];
    const currentGame: AdvFilterConfig[] = [];
    const gameAgnostic: AdvFilterConfig[] = [];
    const otherGame: AdvFilterConfig[] = [];
    for (const filterConfig of matchingFilters) {
        if (filterConfig.game === context.gameSystem) currentGame.push(filterConfig);
        else if (!filterConfig.game) gameAgnostic.push(filterConfig);
        else otherGame.push(filterConfig);
    }

    const sorted = [...currentGame, ...gameAgnostic, ...otherGame];
    contextCache.set(semanticKey, sorted);
    return sorted;
}

function parseRangeFilterNumber(value: string, semanticKey: string): number | null {
    if (isASDamageSemanticKey(semanticKey)) {
        return parseASDamageValue(value);
    }

    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : null;
}

function preParseRangeValues(values: string[], semanticKey: string): ParsedRangeValue[] {
    const parsedValues: ParsedRangeValue[] = [];
    for (const value of values) {
        const rangeMatch = value.match(isASDamageSemanticKey(semanticKey) ? AS_DAMAGE_RANGE_VALUE_PATTERN : RANGE_VALUE_PATTERN);
        if (rangeMatch) {
            const min = parseRangeFilterNumber(rangeMatch[1], semanticKey);
            const max = parseRangeFilterNumber(rangeMatch[2], semanticKey);
            if (min === null || max === null) {
                continue;
            }

            parsedValues.push({
                type: 'range',
                min: Math.min(min, max),
                max: Math.max(min, max),
            });
            continue;
        }

        const num = parseRangeFilterNumber(value, semanticKey);
        if (num !== null) {
            parsedValues.push({ type: 'single', num });
        }
    }
    return parsedValues;
}

function getParsedRangeValues(filter: SemanticToken): ParsedRangeValue[] {
    let cached = parsedRangeValuesCache.get(filter);
    if (!cached) {
        cached = preParseRangeValues(filter.values, filter.field);
        parsedRangeValuesCache.set(filter, cached);
    }
    return cached;
}

/** Both the posting lookup and each candidate use the same query values. */
function getParsedQuantityValues(values: readonly string[]): ReturnType<typeof parseValueWithQuantity>[] {
    let parsed = parsedQuantityValuesCache.get(values);
    if (!parsed) {
        parsed = values.map(parseValueWithQuantity);
        parsedQuantityValuesCache.set(values, parsed);
    }
    return parsed;
}

interface ExternalFilterRuntimeCache {
    allNamesByKey: Map<string, string[]>;
    expandedValuesByKey: Map<string, Map<string, string[]>>;
    unitMatchedNamesByKey: WeakMap<object, Map<string, Set<string>>>;
    indexedResultsByKey: Map<string, { mode: 'match' | 'exclude'; unitIds: Set<string> }>;
}

const externalFilterRuntimeCache = new WeakMap<object, ExternalFilterRuntimeCache>();

function getExternalFilterRuntimeCache<TUnit extends object>(context: EvaluatorContext<TUnit>): ExternalFilterRuntimeCache {
    let cache = externalFilterRuntimeCache.get(context);
    if (!cache) {
        cache = {
            allNamesByKey: new Map<string, string[]>(),
            expandedValuesByKey: new Map<string, Map<string, string[]>>(),
            unitMatchedNamesByKey: new WeakMap<object, Map<string, Set<string>>>(),
            indexedResultsByKey: new Map<string, { mode: 'match' | 'exclude'; unitIds: Set<string> }>(),
        };
        externalFilterRuntimeCache.set(context, cache);
    }
    return cache;
}

function getCachedExternalNames<TUnit extends object>(
    context: EvaluatorContext<TUnit>,
    filterKey: string,
    getAllNames?: () => string[]
): string[] {
    const runtimeCache = getExternalFilterRuntimeCache(context);
    const cachedNames = runtimeCache.allNamesByKey.get(filterKey);
    if (cachedNames) {
        return cachedNames;
    }

    const names = getAllNames ? getAllNames() : [];
    runtimeCache.allNamesByKey.set(filterKey, names);
    return names;
}

function expandExternalFilterValue<TUnit extends object>(
    context: EvaluatorContext<TUnit>,
    filterKey: string,
    value: string,
    allNames: string[]
): string[] {
    const runtimeCache = getExternalFilterRuntimeCache(context);
    let valueCache = runtimeCache.expandedValuesByKey.get(filterKey);
    if (!valueCache) {
        valueCache = new Map<string, string[]>();
        runtimeCache.expandedValuesByKey.set(filterKey, valueCache);
    }

    const cached = valueCache.get(value);
    if (cached) {
        return cached;
    }

    const expanded = value.includes('*')
        ? allNames.filter(name => wildcardToRegex(value).test(name))
        : (() => {
            const exactMatches = allNames.filter(name => name.toLowerCase() === value.toLowerCase());
            if (exactMatches.length > 0) {
                return exactMatches;
            }

            const normalizedValue = normalizeLooseText(value);
            if (!normalizedValue) {
                return [value];
            }

            const looseMatches = allNames.filter(name => normalizeLooseText(name) === normalizedValue);
            return looseMatches.length > 0 ? looseMatches : [value];
        })();

    valueCache.set(value, expanded);
    return expanded;
}

function getUnitMatchedExternalNames<TUnit extends object>(
    context: EvaluatorContext<TUnit>,
    unit: TUnit,
    filterKey: string,
    allNames: string[],
    checkMembership: (name: string) => boolean,
    activeScope?: AvailabilityFilterScope,
): Set<string> {
    const runtimeCache = getExternalFilterRuntimeCache(context);
    let unitCache = runtimeCache.unitMatchedNamesByKey.get(unit);
    if (!unitCache) {
        unitCache = new Map<string, Set<string>>();
        runtimeCache.unitMatchedNamesByKey.set(unit, unitCache);
    }

    const scopeKey = buildExternalFilterScopeCacheKey(activeScope);
    const cacheKey = scopeKey
        ? `${filterKey}\u0001${scopeKey}`
        : filterKey;
    const cached = unitCache.get(cacheKey);
    if (cached) {
        return cached;
    }

    const matchedNames = new Set<string>();
    for (const name of allNames) {
        if (checkMembership(name)) {
            matchedNames.add(name.toLowerCase());
        }
    }

    unitCache.set(cacheKey, matchedNames);
    return matchedNames;
}

function buildExternalFilterScopeCacheKey(activeScope?: AvailabilityFilterScope): string {
    const scopeParts: string[] = [];
    const addNames = (key: string, names: readonly string[] | undefined): void => {
        if (names === undefined) {
            return;
        }

        scopeParts.push(`${key}=${[...names].map(name => name.toLowerCase()).sort().join('\u0001')}`);
    };

    if (activeScope?.bridgeThroughMulMembership) {
        scopeParts.push('bridge=mul');
    }
    addNames('era', activeScope?.eraNames);
    addNames('faction', activeScope?.factionNames);
    addNames('from', activeScope?.availabilityFromNames);
    addNames('rarity', activeScope?.availabilityRarityNames);

    return scopeParts.join('\u0002');
}

function buildIndexedExternalFilterCacheKey(
    filterKey: string,
    operator: SemanticOperator,
    values: readonly string[],
    activeScope?: AvailabilityFilterScope,
): string {
    const normalizedValues = [...values].map(value => value.toLowerCase()).sort().join('\u0001');
    const scopeKey = buildExternalFilterScopeCacheKey(activeScope);

    return scopeKey
        ? `${filterKey}\u0003${operator}\u0003${normalizedValues}\u0003${scopeKey}`
        : `${filterKey}\u0003${operator}\u0003${normalizedValues}`;
}

function addIndexedExternalUnitIds<TUnit extends object>(
    target: Set<string>,
    context: EvaluatorContext<TUnit>,
    filterKey: string,
    names: Iterable<string>,
    activeScope?: AvailabilityFilterScope,
): void {
    for (const name of names) {
        const unitIds = context.getIndexedUnitIds?.(filterKey, name, activeScope);
        if (!unitIds) {
            continue;
        }

        for (const unitId of unitIds) {
            target.add(unitId);
        }
    }
}

function buildIndexedExternalUnitIdSet<TUnit extends object>(
    context: EvaluatorContext<TUnit>,
    filterKey: string,
    names: Iterable<string>,
    activeScope?: AvailabilityFilterScope,
): Set<string> {
    const unitIds = new Set<string>();
    addIndexedExternalUnitIds(unitIds, context, filterKey, names, activeScope);
    return unitIds;
}

function getIndexedExternalFilterResult<TUnit extends object>(
    context: EvaluatorContext<TUnit>,
    filterKey: string,
    operator: SemanticOperator,
    values: readonly string[],
    activeScope?: AvailabilityFilterScope,
): { mode: 'match' | 'exclude'; unitIds: Set<string> } | null {
    if (!context.getIndexedUnitIds || !context.getIndexedFilterValues) {
        return null;
    }

    const indexedNames = context.getIndexedFilterValues(filterKey);
    if (!indexedNames || indexedNames.length === 0) {
        return null;
    }

    const allNames = getCachedExternalNames(context, filterKey, () => [...indexedNames]);
    const runtimeCache = getExternalFilterRuntimeCache(context);
    const cacheKey = buildIndexedExternalFilterCacheKey(filterKey, operator, values, activeScope);
    const cached = runtimeCache.indexedResultsByKey.get(cacheKey);
    if (cached) {
        return cached;
    }

    let result: { mode: 'match' | 'exclude'; unitIds: Set<string> };

    if (operator === '!=') {
        const excludedIds = new Set<string>();
        for (const value of values) {
            addIndexedExternalUnitIds(
                excludedIds,
                context,
                filterKey,
                expandExternalFilterValue(context, filterKey, value, allNames),
                activeScope,
            );
        }

        result = {
            mode: 'exclude',
            unitIds: excludedIds,
        };
    } else if (operator === '&=') {
        let matchingIds: Set<string> | null = null;

        for (const value of values) {
            const expandedNames = expandExternalFilterValue(context, filterKey, value, allNames);
            const valueMatchingIds = buildIndexedExternalUnitIdSet(context, filterKey, expandedNames, activeScope);

            if (matchingIds === null) {
                matchingIds = valueMatchingIds;
                continue;
            }

            for (const unitId of Array.from(matchingIds)) {
                if (!valueMatchingIds.has(unitId)) {
                    matchingIds.delete(unitId);
                }
            }
        }

        result = {
            mode: 'match',
            unitIds: matchingIds ?? new Set<string>(),
        };
    } else {
        const allowedNamesByLower = new Map<string, string>();
        for (const value of values) {
            for (const name of expandExternalFilterValue(context, filterKey, value, allNames)) {
                const lowerName = name.toLowerCase();
                if (!allowedNamesByLower.has(lowerName)) {
                    allowedNamesByLower.set(lowerName, name);
                }
            }
        }

        const matchingIds = buildIndexedExternalUnitIdSet(
            context,
            filterKey,
            allowedNamesByLower.values(),
            activeScope,
        );

        if (operator === '==') {
            const excludedIds = new Set<string>();
            for (const name of allNames) {
                if (!allowedNamesByLower.has(name.toLowerCase())) {
                    addIndexedExternalUnitIds(excludedIds, context, filterKey, [name], activeScope);
                }
            }

            for (const unitId of excludedIds) {
                matchingIds.delete(unitId);
            }
        }

        result = {
            mode: 'match',
            unitIds: matchingIds,
        };
    }

    runtimeCache.indexedResultsByKey.set(cacheKey, result);
    return result;
}

type ScopedFilterKey = 'era' | 'faction' | 'availabilityFrom' | 'availabilityRarity';

function getAllScopedNamesGetter<TUnit extends object>(
    context: EvaluatorContext<TUnit>,
    filterKey: ScopedFilterKey,
): (() => string[]) | undefined {
    switch (filterKey) {
        case 'era':
            return context.getAllEraNames;
        case 'faction':
            return context.getAllFactionNames;
        case 'availabilityFrom':
            return context.getAllAvailabilityFromNames;
        case 'availabilityRarity':
            return context.getAllAvailabilityRarityNames;
    }
}

function getPositiveScopedNamesFromFilter<TUnit extends object>(
    filter: SemanticToken,
    context: EvaluatorContext<TUnit>,
    filterKey: ScopedFilterKey,
): string[] | null {
    const isScopedFilter = getSortedFilterConfigs(context, filter.field).some(conf => conf.key === filterKey);
    const getAllNames = getAllScopedNamesGetter(context, filterKey);
    if (!isScopedFilter || filter.operator === '!=' || !getAllNames) {
        return null;
    }

    const allNames = getCachedExternalNames(context, filterKey, getAllNames);
    const expandedNames = new Set<string>();
    for (const value of filter.values) {
        for (const name of expandExternalFilterValue(context, filterKey, value, allNames)) {
            expandedNames.add(name);
        }
    }

    return expandedNames.size > 0 ? Array.from(expandedNames) : null;
}

function collectScopedNames<TUnit extends object>(
    node: ASTNode,
    context: EvaluatorContext<TUnit>,
    filterKey: ScopedFilterKey,
): string[] | null {
    if (node.type === 'filter') {
        return getPositiveScopedNamesFromFilter(node.token, context, filterKey);
    }

    if (node.type !== 'group' || node.children.length === 0) {
        return null;
    }

    if (node.operator === 'OR') {
        const names = new Set<string>();
        for (const child of node.children) {
            const childNames = collectScopedNames(child, context, filterKey);
            if (!childNames) {
                return null;
            }
            for (const name of childNames) {
                names.add(name);
            }
        }
        return names.size > 0 ? Array.from(names) : null;
    }

    const names = new Set<string>();
    for (const child of node.children) {
        const childNames = collectScopedNames(child, context, filterKey);
        if (!childNames) {
            continue;
        }
        for (const name of childNames) {
            names.add(name);
        }
    }

    return names.size > 0 ? Array.from(names) : null;
}

function mergeActiveNames(
    inheritedNames: readonly string[] | undefined,
    scopedNames: readonly string[] | null,
): readonly string[] | undefined {
    if (inheritedNames === undefined) {
        return scopedNames ? [...scopedNames] : undefined;
    }

    if (!scopedNames || scopedNames.length === 0) {
        return [...inheritedNames];
    }

    const scopedByLowerName = new Map(scopedNames.map(name => [name.toLowerCase(), name]));
    const intersection: string[] = [];
    for (const name of inheritedNames) {
        const match = scopedByLowerName.get(name.toLowerCase());
        if (match) {
            intersection.push(match);
        }
    }

    return intersection;
}

function getAndGroupAvailabilityScope<TUnit extends object>(
    group: GroupASTNode,
    context: EvaluatorContext<TUnit>,
    activeScope?: AvailabilityFilterScope,
): AvailabilityFilterScope {
    return {
        bridgeThroughMulMembership: activeScope?.bridgeThroughMulMembership,
        eraNames: mergeActiveNames(activeScope?.eraNames, collectScopedNames(group, context, 'era')),
        factionNames: mergeActiveNames(activeScope?.factionNames, collectScopedNames(group, context, 'faction')),
        availabilityFromNames: mergeActiveNames(activeScope?.availabilityFromNames, collectScopedNames(group, context, 'availabilityFrom')),
        availabilityRarityNames: mergeActiveNames(activeScope?.availabilityRarityNames, collectScopedNames(group, context, 'availabilityRarity')),
    };
}

/**
 * Evaluate a single filter config against a unit.
 * Returns true if the unit matches the filter config.
 */
function evaluateSingleFilterConfig<TUnit extends object>(
    conf: AdvFilterConfig,
    operator: SemanticOperator,
    values: string[],
    unit: TUnit,
    context: EvaluatorContext<TUnit>,
    parsedRangeValues: ParsedRangeValue[],
    activeScope?: AvailabilityFilterScope,
): boolean {
    if (conf.key === 'unique') {
        return evaluateBooleanFilter(!!context.getUniqueMemberships?.(unit, activeScope).length, operator, values, conf);
    }
    // Handle external filters (era, faction) - these use ID-based lookups
    if (conf.external) {
        return evaluateExternalFilter(unit, operator, values, conf, context, activeScope);
    }
    
    // Get unit value for this filter
    let unitValue: unknown;
    if (conf.key === 'bv' && context.getAdjustedBV) {
        unitValue = context.getAdjustedBV(unit);
    } else if (conf.key === 'as.PV' && context.getAdjustedPV) {
        unitValue = context.getAdjustedPV(unit);
    } else if (conf.key === 'as._mv' && context.getASMovementValues) {
        // Special handling for AS movement value - linked to motive filter
        // Returns array of values to check (filtered by active motive selection)
        const mvValues = context.getASMovementValues(unit);
        if (mvValues.length === 0) return operator === '!=';
        // For range filter, check if ANY value matches the range
        return evaluateRangeFilterMultiValue(mvValues, operator, parsedRangeValues);
    } else if (conf.countable && context.getCountableValues) {
        // For countable filters (equipment, etc.), get names from counts
        const counts = context.getCountableValues(unit, conf.key);
        unitValue = counts ? Array.from(counts.keys()) : [];
    } else {
        unitValue = context.getProperty(unit, conf.key);
    }
    
    // Handle different filter types
    if (conf.type === AdvFilterType.RANGE || conf.numeric) {
        return evaluateRangeFilter(unitValue, operator, parsedRangeValues, conf);
    } else if (conf.type === AdvFilterType.BOOLEAN) {
        return evaluateBooleanFilter(unitValue, operator, values, conf);
    } else if (conf.type === AdvFilterType.DROPDOWN) {
        return evaluateDropdownFilter(unit, unitValue, operator, values, conf, context);
    } else if (conf.type === AdvFilterType.SEMANTIC) {
        return evaluateSemanticFilter(unitValue, operator, values);
    }
    
    return true;
}

function evaluateBooleanFilter(
    unitValue: unknown,
    operator: SemanticOperator,
    values: string[],
    conf: AdvFilterConfig,
): boolean {
    const actualValue = getBooleanFilterUnitValue(conf, unitValue);
    const expectedValues = values
        .map(value => parseBooleanFilterSemanticValue(value))
        .filter((value): value is boolean => value !== null);

    if (expectedValues.length === 0) {
        return operator === '!=';
    }

    if (operator === '!=') {
        return expectedValues.every(expectedValue => actualValue !== expectedValue);
    }

    if (operator === '&=') {
        return expectedValues.every(expectedValue => actualValue === expectedValue);
    }

    return expectedValues.some(expectedValue => actualValue === expectedValue);
}

/**
 * Evaluate a single filter against a unit.
 * Returns true if the unit matches the filter.
 * 
 * For filters with duplicate semantic keys (e.g., 'type' for both CLASSIC and ALPHA_STRIKE),
 * this checks ALL matching configs and returns true if ANY match.
 */
export function matchesSemanticFilter<TUnit extends object>(
    filter: SemanticToken,
    unit: TUnit,
    context: EvaluatorContext<TUnit>,
    activeScope?: AvailabilityFilterScope,
): boolean {
    const sortedFilters = getSortedFilterConfigs(context, filter.field);
    if (sortedFilters.length === 0) return true; // Unknown filter - pass through

    const { operator, values } = filter;
    const parsedRangeValues = getParsedRangeValues(filter);
    
    // For != (exclude) operator, ALL configs must pass (AND logic for exclusion)
    // For other operators, ANY config can match (OR logic for inclusion)
    if (operator === '!=') {
        // Exclusion: unit must NOT match ANY of the configs
        return sortedFilters.every(conf => 
            evaluateSingleFilterConfig(conf, operator, values, unit, context, parsedRangeValues, activeScope)
        );
    } else {
        // Inclusion: unit must match AT LEAST ONE config
        return sortedFilters.some(conf => 
            evaluateSingleFilterConfig(conf, operator, values, unit, context, parsedRangeValues, activeScope)
        );
    }
}

function matchIndexedStoredValues<TUnit extends object>(
    filterKey: string,
    rawValue: string,
    context: EvaluatorContext<TUnit>
): string[] {
    const storedValues = context.getIndexedFilterValues?.(filterKey) ?? [];
    if (storedValues.length === 0) {
        return [];
    }

    const normalizedSearch = rawValue.toLowerCase();
    const normalizedLooseSearch = normalizeLooseText(rawValue);
    const isWildcard = rawValue.includes('*');
    const matcher = isWildcard ? wildcardToRegex(rawValue) : null;
    const matchedValues: string[] = [];

    for (const storedValue of storedValues) {
        const displayName = context.getDisplayName?.(filterKey, storedValue);
        const candidates = displayName && displayName !== storedValue
            ? [storedValue, displayName]
            : [storedValue];

        const matches = isWildcard
            ? candidates.some(candidate => matcher!.test(candidate))
            : candidates.some(candidate => {
                if (candidate.toLowerCase() === normalizedSearch) {
                    return true;
                }
                if (!normalizedLooseSearch) {
                    return false;
                }
                return normalizeLooseText(candidate) === normalizedLooseSearch;
            });

        if (matches) {
            matchedValues.push(storedValue);
        }
    }

    return matchedValues;
}

function buildIndexedASSpecialCandidateSet<TUnit extends object>(
    operator: SemanticOperator,
    values: string[],
    context: EvaluatorContext<TUnit>,
    activeScope?: AvailabilityFilterScope,
): Set<string> | null {
    if (operator === '!=' || (operator !== '=' && operator !== '==' && operator !== '&=')) {
        return null;
    }

    if ((context.getIndexedFilterValues?.('as.specials') ?? []).length === 0) {
        return null;
    }

    const state = operator === '&=' ? 'and' : 'or';
    return buildIndexedASSpecialSelectionCandidates(
        values.map(name => ({ name, state })),
        token => context.getIndexedUnitIds?.('as.specials', token, activeScope),
    );
}

function buildIndexedCandidateSetForConfig<TUnit extends object>(
    conf: AdvFilterConfig,
    operator: SemanticOperator,
    values: string[],
    context: EvaluatorContext<TUnit>,
    activeScope?: AvailabilityFilterScope,
): Set<string> | null {
    if (!context.getIndexedUnitIds || !context.getIndexedFilterValues) {
        return null;
    }
    if (conf.key === 'as.specials') {
        return buildIndexedASSpecialCandidateSet(operator, values, context, activeScope);
    }
    if (conf.type === AdvFilterType.BOOLEAN) {
        return conf.external ? null : buildIndexedBooleanCandidateSet(conf, operator, values, context, activeScope);
    }

    if (conf.type === AdvFilterType.DROPDOWN && conf.countable) {
        return buildIndexedCountableCandidateSet(conf, operator, values, context, activeScope);
    }

    if (conf.type !== AdvFilterType.DROPDOWN) {
        return null;
    }

    if (!usesIndexedDropdownUniverse(conf)) {
        return null;
    }

    if (conf.external && operator !== '!=') {
        const indexedResult = getIndexedExternalFilterResult(context, conf.key, operator, values, activeScope);
        if (indexedResult && indexedResult.mode === 'match') {
            return new Set<string>(indexedResult.unitIds);
        }
    }

    if (operator === '!=') {
        return null;
    }

    const indexedValues = context.getIndexedFilterValues(conf.key);
    if (!indexedValues || indexedValues.length === 0) {
        return null;
    }

    const addStoredValueUnits = (storedValue: string, target: Set<string>): void => {
        const unitIds = context.getIndexedUnitIds?.(conf.key, storedValue, activeScope);
        if (!unitIds) {
            return;
        }
        for (const unitId of unitIds) {
            target.add(unitId);
        }
    };

    if (operator === '=' || operator === '==') {
        const candidateIds = new Set<string>();
        for (const value of values) {
            for (const storedValue of matchIndexedStoredValues(conf.key, value, context)) {
                addStoredValueUnits(storedValue, candidateIds);
            }
        }
        return candidateIds;
    }

    if (operator === '&=') {
        let candidateIds: Set<string> | null = null;
        for (const value of values) {
            const valueCandidateIds = new Set<string>();
            for (const storedValue of matchIndexedStoredValues(conf.key, value, context)) {
                addStoredValueUnits(storedValue, valueCandidateIds);
            }

            if (candidateIds === null) {
                candidateIds = valueCandidateIds;
                continue;
            }

            for (const unitId of Array.from(candidateIds)) {
                if (!valueCandidateIds.has(unitId)) {
                    candidateIds.delete(unitId);
                }
            }
        }
        return candidateIds ?? new Set<string>();
    }

    return null;
}

function buildIndexedCountableCandidateSet<TUnit extends object>(
    conf: AdvFilterConfig,
    operator: SemanticOperator,
    values: string[],
    context: EvaluatorContext<TUnit>,
    activeScope?: AvailabilityFilterScope,
): Set<string> | null {
    if (operator !== '=' && operator !== '==' && operator !== '&=') {
        return null;
    }

    const indexedValues = context.getIndexedFilterValues?.(conf.key) ?? [];
    if (indexedValues.length === 0) {
        return null;
    }

    const candidatesForValue = (name: string): Set<string> => {
        const normalizedName = conf.valueNormalizer?.(name) ?? name;
        const candidates = new Set<string>();
        for (const storedValue of matchIndexedStoredValues(conf.key, normalizedName, context)) {
            for (const unitId of context.getIndexedUnitIds?.(conf.key, storedValue, activeScope) ?? []) {
                candidates.add(unitId);
            }
        }
        return candidates;
    };

    const queries = getParsedQuantityValues(values);
    if (operator === '&=') {
        let candidates: Set<string> | null = null;
        for (const { name } of queries) {
            const valueCandidates = candidatesForValue(name);
            if (candidates === null) {
                candidates = valueCandidates;
                continue;
            }
            for (const unitId of candidates) {
                if (!valueCandidates.has(unitId)) candidates.delete(unitId);
            }
        }
        return candidates ?? new Set<string>();
    }

    const candidates = new Set<string>();
    for (const { name } of queries) {
        for (const unitId of candidatesForValue(name)) candidates.add(unitId);
    }
    return candidates;
}

function buildIndexedBooleanCandidateSet<TUnit extends object>(
    conf: AdvFilterConfig,
    operator: SemanticOperator,
    values: string[],
    context: EvaluatorContext<TUnit>,
    activeScope?: AvailabilityFilterScope,
): Set<string> | null {
    if (operator === '&=') {
        return null;
    }

    const indexedValues = context.getIndexedFilterValues?.(conf.key) ?? [];
    if (indexedValues.length === 0) {
        return null;
    }

    const parsedValues = values
        .map(value => parseBooleanFilterSemanticValue(value))
        .filter((value): value is boolean => value !== null);
    if (parsedValues.length === 0) {
        return null;
    }

    const expectedValues = new Set(parsedValues);
    const targetValues = new Set<boolean>();
    if (operator === '!=') {
        for (const value of [true, false]) {
            if (!expectedValues.has(value)) {
                targetValues.add(value);
            }
        }
    } else {
        for (const value of expectedValues) {
            targetValues.add(value);
        }
    }

    const candidateIds = new Set<string>();
    for (const targetValue of targetValues) {
        const indexedIds = context.getIndexedUnitIds?.(conf.key, targetValue ? 'yes' : 'no', activeScope);
        if (!indexedIds) {
            continue;
        }

        for (const unitId of indexedIds) {
            candidateIds.add(unitId);
        }
    }

    return candidateIds;
}

function getIndexedCandidateIdsForFilter<TUnit extends object>(
    filter: SemanticToken,
    context: EvaluatorContext<TUnit>,
    activeScope?: AvailabilityFilterScope,
): Set<string> | null {
    const sortedFilters = getSortedFilterConfigs(context, filter.field);
    if (sortedFilters.length === 0) {
        return null;
    }

    const candidateSets: Set<string>[] = [];
    for (const conf of sortedFilters) {
        const candidateSet = buildIndexedCandidateSetForConfig(conf, filter.operator, filter.values, context, activeScope);
        if (!candidateSet) {
            return null;
        }
        candidateSets.push(candidateSet);
    }

    const combined = new Set<string>();
    for (const candidateSet of candidateSets) {
        for (const unitId of candidateSet) {
            combined.add(unitId);
        }
    }
    return combined;
}

function getIndexedCandidateIdsForNode<TUnit extends object>(
    node: ASTNode,
    context: EvaluatorContext<TUnit>,
    activeScope?: AvailabilityFilterScope,
): Set<string> | null {
    switch (node.type) {
        case 'text':
            return null;
        case 'filter':
            return getIndexedCandidateIdsForFilter(node.token, context, activeScope);
        case 'group':
            if (node.children.length === 0) {
                return null;
            }

            if (node.operator === 'AND') {
                const nextActiveScope = getAndGroupAvailabilityScope(node, context, activeScope);
                const childCandidates = node.children
                    .map(child => getIndexedCandidateIdsForNode(child, context, nextActiveScope))
                    .filter((candidate): candidate is Set<string> => candidate !== null);

                if (childCandidates.length === 0) {
                    return null;
                }

                const intersection = new Set<string>(childCandidates[0]);
                for (let index = 1; index < childCandidates.length; index++) {
                    const candidateSet = childCandidates[index];
                    for (const unitId of Array.from(intersection)) {
                        if (!candidateSet.has(unitId)) {
                            intersection.delete(unitId);
                        }
                    }
                }
                return intersection;
            }

            const branchCandidates: Set<string>[] = [];
            for (const child of node.children) {
                const candidateSet = getIndexedCandidateIdsForNode(child, context, activeScope);
                if (!candidateSet) {
                    return null;
                }
                branchCandidates.push(candidateSet);
            }

            const union = new Set<string>();
            for (const candidateSet of branchCandidates) {
                for (const unitId of candidateSet) {
                    union.add(unitId);
                }
            }
            return union;
        default:
            return null;
    }
}

/**
 * Evaluate an external filter (era, faction) that uses ID-based lookups.
 * Supports wildcards (e.g., "Capel*" to match "Capellan Confederation").
 */
function evaluateExternalFilter<TUnit extends object>(
    unit: TUnit,
    operator: SemanticOperator,
    values: string[],
    conf: AdvFilterConfig,
    context: EvaluatorContext<TUnit>,
    activeScope?: AvailabilityFilterScope,
): boolean {
    // Determine the membership check function and all names getter based on filter key
    let checkMembership: (name: string) => boolean;
    let getAllNames: (() => string[]) | undefined;
    
    if (conf.key === 'era' && context.unitBelongsToEra) {
        checkMembership = (name: string) => context.unitBelongsToEra!(unit, name, activeScope);
        getAllNames = context.getAllEraNames;
    } else if (conf.key === 'faction' && context.unitBelongsToFaction) {
        checkMembership = (name: string) => context.unitBelongsToFaction!(unit, name, activeScope?.eraNames);
        getAllNames = context.getAllFactionNames;
    } else if (conf.key === 'availabilityFrom' && context.unitMatchesAvailabilityFrom) {
        checkMembership = (name: string) => context.unitMatchesAvailabilityFrom!(unit, name, activeScope);
        getAllNames = context.getAllAvailabilityFromNames;
    } else if (conf.key === 'availabilityRarity' && context.unitMatchesAvailabilityRarity) {
        checkMembership = (name: string) => context.unitMatchesAvailabilityRarity!(unit, name, activeScope);
        getAllNames = context.getAllAvailabilityRarityNames;
    } else if (conf.key === 'forcePack' && context.unitBelongsToForcePack) {
        checkMembership = (name: string) => context.unitBelongsToForcePack!(unit, name);
        getAllNames = context.getAllForcePackNames;
    } else if (conf.key === FORMATION_TARGET_FILTER_KEY && context.unitMatchesFormationTarget) {
        checkMembership = (name: string) => context.unitMatchesFormationTarget!(unit, name);
        getAllNames = context.getAllFormationNames;
    } else {
        // External filter handler not provided, pass through
        return true;
    }

    const filterKey = conf.key;
    const allNames = getCachedExternalNames(context, filterKey, getAllNames);
    const indexedResult = getIndexedExternalFilterResult(context, filterKey, operator, values, activeScope);
    if (indexedResult) {
        const unitId = context.getUnitId(unit);
        return indexedResult.mode === 'exclude'
            ? !indexedResult.unitIds.has(unitId)
            : indexedResult.unitIds.has(unitId);
    }

    const expandedValues = values.flatMap(value => expandExternalFilterValue(context, filterKey, value, allNames));
    
    // Handle operators
    if (operator === '!=') {
        // Exclude if unit matches ANY of the values
        for (const val of expandedValues) {
            if (checkMembership(val)) {
                return false;
            }
        }
        return true;
    } else if (operator === '==') {
        const allowedNames = new Set(expandedValues.map(val => val.toLowerCase()));
        const unitMatchedNames = allNames.length > 0
            ? getUnitMatchedExternalNames(context, unit, filterKey, allNames, checkMembership, activeScope)
            : null;

        if (!unitMatchedNames) {
            return expandedValues.some(val => checkMembership(val));
        }

        if (unitMatchedNames.size === 0) {
            return false;
        }

        for (const name of unitMatchedNames) {
            if (!allowedNames.has(name)) {
                return false;
            }
        }
        return true;
    } else if (operator === '&=') {
        const unitMatchedNames = allNames.length > 0
            ? getUnitMatchedExternalNames(context, unit, filterKey, allNames, checkMembership, activeScope)
            : null;

        if (unitMatchedNames) {
            for (const value of values) {
                const matches = expandExternalFilterValue(context, filterKey, value, allNames);
                if (matches.length === 0 || !matches.some(name => unitMatchedNames.has(name.toLowerCase()))) {
                    return false;
                }
            }
            return true;
        }

        // AND: unit must match ALL of the values (with wildcard expansion, at least one per original pattern)
        for (const val of values) {
            if (val.includes('*') && getAllNames) {
                // For wildcard AND, at least one matching name must be satisfied
                let matchFound = false;
                for (const name of expandExternalFilterValue(context, filterKey, val, allNames)) {
                    if (checkMembership(name)) {
                        matchFound = true;
                        break;
                    }
                }
                if (!matchFound) return false;
            } else {
                if (!checkMembership(val)) return false;
            }
        }
        return true;
    } else {
        // Include if unit matches ANY of the values (OR logic for =)
        for (const val of expandedValues) {
            if (checkMembership(val)) {
                return true;
            }
        }
        return false;
    }
}

/**
 * Evaluate a range filter (numeric comparison).
 */
function evaluateRangeFilter(
    unitValue: unknown,
    operator: SemanticOperator,
    parsedValues: ParsedRangeValue[],
    conf: AdvFilterConfig
): boolean {
    if (unitValue == null) return conf.includeMissing === true;
    
    const numValue = typeof unitValue === 'number' ? unitValue : Number.parseFloat(String(unitValue));
    if (isNaN(numValue)) return false;
    
    // Handle ignored values
    if (conf.ignoreValues && conf.ignoreValues.includes(unitValue)) {
        return true; // Pass through ignored values
    }
    
    for (const parsedValue of parsedValues) {
        if (parsedValue.type === 'range') {
            const { min, max } = parsedValue;
            const inRange = numValue >= min && numValue <= max;
            
            if (operator === '!=') {
                if (inRange) return false; // Exclude if in range
            } else if (operator === '=') {
                if (inRange) return true; // Include if in range
            }
            continue;
        }

        const filterNum = parsedValue.num;
        
        switch (operator) {
            case '=':
                if (numValue === filterNum) return true;
                break;
            case '!=':
                if (numValue === filterNum) return false;
                break;
            case '>':
                if (numValue <= filterNum) return false;
                break;
            case '>=':
                if (numValue < filterNum) return false;
                break;
            case '<':
                if (numValue >= filterNum) return false;
                break;
            case '<=':
                if (numValue > filterNum) return false;
                break;
        }
    }
    
    // For = operator with no match, return false; for != return true
    return operator === '!=' || operator === '>' || operator === '>=' || operator === '<' || operator === '<=';
}

/**
 * Evaluate a range filter against multiple numeric values.
 * Returns true if ANY of the values matches the filter.
 * Used for linked filters like as._mv where we check multiple movement mode values.
 */
function evaluateRangeFilterMultiValue(
    unitValues: number[],
    operator: SemanticOperator,
    parsedValues: ParsedRangeValue[],
): boolean {
    if (unitValues.length === 0) return operator === '!=';
    
    // For exclusion operator, ALL values must pass (not match)
    // For inclusion operators, ANY value matching is sufficient
    if (operator === '!=') {
        // All values must not match any of the filter values
        for (const unitValue of unitValues) {
            for (const parsedValue of parsedValues) {
                if (parsedValue.type === 'range') {
                    if (unitValue >= parsedValue.min && unitValue <= parsedValue.max) return false;
                    continue;
                }
                if (unitValue === parsedValue.num) return false;
            }
        }
        return true;
    } else {
        // At least one value must match the range
        for (const unitValue of unitValues) {
            for (const parsedValue of parsedValues) {
                if (parsedValue.type === 'range') {
                    if (unitValue >= parsedValue.min && unitValue <= parsedValue.max) return true;
                    continue;
                }
                switch (operator) {
                    case '=':
                        if (unitValue === parsedValue.num) return true;
                        break;
                    case '>':
                        if (unitValue > parsedValue.num) return true;
                        break;
                    case '>=':
                        if (unitValue >= parsedValue.num) return true;
                        break;
                    case '<':
                        if (unitValue < parsedValue.num) return true;
                        break;
                    case '<=':
                        if (unitValue <= parsedValue.num) return true;
                        break;
                }
            }
        }
        return false;
    }
}

/**
 * Check if a unit count satisfies a quantity constraint.
 */
function checkQuantityConstraint(
    unitCount: number,
    constraint: QuantityConstraint | null,
): boolean {
    // No constraint means "at least 1"
    if (!constraint) {
        return unitCount >= 1;
    }

    return checkQuantityConstraintCore(
        unitCount,
        constraint.count,
        constraint.operator,
        constraint.countMax,
    );
}

/**
 * Evaluate a dropdown filter (string matching with quantity support).
 */
function evaluateDropdownFilter<TUnit extends object>(
    unit: TUnit,
    unitValue: unknown,
    operator: SemanticOperator,
    values: string[],
    conf: AdvFilterConfig,
    context: EvaluatorContext<TUnit>
): boolean {
    if (conf.key === 'as.specials') {
        let queries = compiledASSpecialQueriesCache.get(values);
        if (!queries) {
            queries = compileASSpecialQueries(values);
            compiledASSpecialQueriesCache.set(values, queries);
        }
        return evaluateASSpecialsFilter(
            unitValue,
            operator,
            queries,
            context.getIndexedASSpecials?.(context.getUnitId(unit)),
        );
    }

    if (conf.key === 'rulesRefs' && (operator === '=' || operator === '==')) {
        const selectedRulesRefs = Array.from(new Set(values.flatMap(value => {
            const indexedMatches = matchIndexedStoredValues(conf.key, value, context);
            return indexedMatches.length > 0 ? indexedMatches : [value];
        })));
        return unitMatchesRulesRefsSelection(unitValue, selectedRulesRefs);
    }

    if (unitValue == null) return operator === '!=';
    
    // Normalize unit value(s) to array
    const unitValues = Array.isArray(unitValue) ? unitValue : [unitValue];
    const aliases = conf.countable ? context.getCountableAliases?.(unit, conf.key) : undefined;
    const unitEntries = unitValues.filter(v => !aliases?.has(String(v).toLowerCase())).map(v => {
        const raw = String(v);
        const rawLower = raw.toLowerCase();
        const candidates = new Set<string>([rawLower]);
        if (aliases) {
            for (const [alias, target] of aliases) {
                if (target === rawLower) candidates.add(alias);
            }
        }

        if (context.getDisplayName) {
            const displayName = context.getDisplayName(conf.key, raw);
            if (displayName) {
                candidates.add(displayName.toLowerCase());
            }
        }

        return {
            rawLower,
            candidates
        };
    });
    
    // Apply value normalizer if defined (motive code 'j' -> 'Jump')
    const normalizeValue = conf.valueNormalizer || ((v: string) => v);
    
    // Check if we need quantity counting (for countable filters like equipment)
    const needsQuantityCounting = conf.countable && context.getCountableValues;
    const countableValues = needsQuantityCounting ? context.getCountableValues!(unit, conf.key) : null;

    const getMatchedEntries = (name: string) => {
        if (name.includes('*')) {
            const regex = wildcardToRegex(name);
            return unitEntries.filter(entry => Array.from(entry.candidates).some(candidate => regex.test(candidate)));
        }

        const lowerName = name.toLowerCase();
        return unitEntries.filter(entry => entry.candidates.has(lowerName));
    };

    const getMatchCount = (matchedEntries: typeof unitEntries) => {
        if (!countableValues) {
            return matchedEntries.length;
        }

        return matchedEntries.reduce((total, entry) => total + (countableValues.get(entry.rawLower) || 0), 0);
    };
    
    const quantities = needsQuantityCounting ? getParsedQuantityValues(values) : undefined;
    const exclusiveMatches = operator === '==' ? new Set<string>() : undefined;
    for (let i = 0; i < values.length; i++) {
        const query = quantities?.[i];
        const entries = getMatchedEntries(normalizeValue(query?.name ?? values[i]));
        const matches = entries.length > 0
            && (!quantities || checkQuantityConstraint(getMatchCount(entries), query?.constraint ?? null));

        if (operator === '&=' && !matches) return false;
        if (operator === '!=' && matches) return false;
        if (exclusiveMatches && matches) {
            for (const entry of entries) exclusiveMatches.add(entry.rawLower);
        } else if (matches && operator !== '&=' && operator !== '!=') {
            return true;
        }
    }
    if (exclusiveMatches) return exclusiveMatches.size > 0 && unitEntries.every(entry => exclusiveMatches.has(entry.rawLower));
    return operator === '&=' || operator === '!=';
}

/**
 * Evaluate a semantic filter (exact text match with wildcards).
 */
function evaluateSemanticFilter(
    unitValue: unknown,
    operator: SemanticOperator,
    values: string[]
): boolean {
    if (unitValue == null) return operator === '!=';
    
    const unitStr = String(unitValue).toLowerCase();
    
    for (const val of values) {
        const isWildcard = val.includes('*');
        let matches = false;
        
        if (isWildcard) {
            const regex = wildcardToRegex(val);
            matches = regex.test(unitStr);
        } else {
            matches = unitStr === val.toLowerCase();
        }
        
        if (operator === '!=') {
            if (matches) return false;
        } else if (operator === '=' || operator === '==' || operator === '&=') {
            if (matches) return true;
        }
    }
    
    return operator === '!=';
}

function isPositiveUnique(node: ASTNode): boolean {
    return node.type === 'filter' && node.token.field === 'unique' && node.token.values.length === 1
        && parseBooleanFilterSemanticValue(node.token.values[0]) === (node.token.operator !== '!=');
}

export function requiresUnique(node: ASTNode): boolean {
    if (node.type !== 'group') return isPositiveUnique(node);
    return node.operator === 'AND' ? node.children.some(requiresUnique)
        : node.children.length > 0 && node.children.every(requiresUnique);
}

function hasAvailabilityCondition(node: ASTNode): boolean {
    if (node.type === 'group') return node.children.some(hasAvailabilityCondition);
    return node.type === 'filter' && ['era', 'faction', 'from', 'rarity'].includes(node.token.field);
}

/**
 * A shared Unique condition must use the scope of the alternative that matched.
 * Keep unrelated terms outside the OR so neither text scoring nor index work is duplicated.
 */
function scopeUniqueBranches(node: ASTNode, inherited: readonly FilterASTNode[] = []): ASTNode {
    if (node.type === 'group' && node.operator === 'OR') {
        return { ...node, children: node.children.map(child => scopeUniqueBranches(child, inherited)) };
    }

    const unique = [...inherited];
    const terms: ASTNode[] = [];
    function collect(child: ASTNode): void {
        if (child.type === 'group' && child.operator === 'AND') child.children.forEach(collect);
        else if (child.type === 'filter' && child.token.field === 'unique') unique.push(child);
        else terms.push(child);
    }
    collect(node);
    let scoped = false;
    const children = terms.map(child => {
        if (child.type !== 'group') return child;
        if (!unique.length || !hasAvailabilityCondition(child)) return scopeUniqueBranches(child);
        scoped = true;
        return scopeUniqueBranches(child, unique);
    });
    // Keep a positive condition above sibling alternatives to bind them to one actual membership.
    children.push(...(scoped ? unique.filter(isPositiveUnique) : unique));
    return { type: 'group', operator: 'AND', start: node.start, end: node.end, children };
}

interface PreparedASTNode<TUnit> {
    matches(unit: TUnit, membership?: UniqueMembership): boolean;
    matchingText(unit: TUnit, membership?: UniqueMembership): string[];
}

function matchesMembership(pair: UniqueMembership, parent?: UniqueMembership): boolean {
    return !parent || (pair.eraId === parent.eraId && (parent.factionId === undefined || pair.factionId === parent.factionId));
}

/**
 * Resolve query facts once, including inherited availability scopes and escaped
 * text. Closures retain query data only; unit facts are read on each evaluation.
 */
function prepareASTNode<TUnit extends object>(
    node: ASTNode,
    context: EvaluatorContext<TUnit>,
    activeScope?: AvailabilityFilterScope,
): PreparedASTNode<TUnit> {
    if (node.type === 'text') {
        const text = unescapeText(node.value);
        return {
            matches: unit => context.matchesText?.(unit, text) ?? true,
            matchingText: unit => context.matchesText?.(unit, text) ? [text] : [],
        };
    }
    if (node.type === 'filter') {
        return {
            matches: unit => matchesSemanticFilter(node.token, unit, context, activeScope),
            matchingText: () => [],
        };
    }
    if (node.children.length === 0) {
        return { matches: () => true, matchingText: () => [] };
    }

    const isAnd = node.operator === 'AND';
    const scope = isAnd ? getAndGroupAvailabilityScope(node, context, activeScope) : activeScope;
    const unique = isAnd && node.children.some(isPositiveUnique) ? context.getUniqueMemberships : undefined;
    const children: PreparedASTNode<TUnit>[] = [];
    for (const child of node.children) {
        if (unique && isPositiveUnique(child)) continue;
        // Positive RAT choices are checked on the tagged membership. A unit-wide check can
        // reject Unknown or a lower rarity because another faction has a record.
        if (unique && child.type === 'filter' && child.token.operator === '='
            && (child.token.field === 'from' || child.token.field === 'rarity')) {
            const from = child.token.field === 'from';
            const key = from ? 'availabilityFromNames' : 'availabilityRarityNames';
            const names = getPositiveScopedNamesFromFilter(child.token, context, from ? 'availabilityFrom' : 'availabilityRarity');
            if (names && scope?.[key]?.length) {
                // The group scope combines choices. Separate clauses must each match the same entry.
                if (scope[key].some(name => !names.includes(name))) {
                    const clause = { ...scope, [key]: names };
                    children.push({
                        matches: (unit, pair) => unique(unit, clause).some(candidate => matchesMembership(candidate, pair)),
                        matchingText: () => [],
                    });
                }
                continue;
            }
        }
        children.push(prepareASTNode(child, context, scope));
    }
    const group: PreparedASTNode<TUnit> = {
        matches: isAnd
            ? (unit, membership) => children.every(child => child.matches(unit, membership))
            : (unit, membership) => children.some(child => child.matches(unit, membership)),
        matchingText: isAnd
            ? (unit, membership) => children.flatMap(child => child.matchingText(unit, membership))
            // Relevance uses the first matching OR branch, as filtering does.
            : (unit, membership) => children.find(child => child.matches(unit, membership))?.matchingText(unit, membership) ?? [],
    };
    if (!unique) return group;

    // Walk the unit's actual tags instead of expanding the Cartesian product of OR branches.
    const matchingMembership = (unit: TUnit, parent?: UniqueMembership) =>
        unique(unit, scope).find(pair => matchesMembership(pair, parent) && group.matches(unit, pair));
    return {
        matches: (unit, parent) => matchingMembership(unit, parent) !== undefined,
        matchingText: (unit, parent) => {
            const membership = matchingMembership(unit, parent);
            return membership ? group.matchingText(unit, membership) : [];
        },
    };
}

/**
 * One search owns this evaluation and its candidate postings. Filtering and
 * relevance read the same prepared scopes; nothing is retained across searches.
 * Indexes narrow candidates only: the rule evaluator still verifies each unit.
 */
export function prepareASTSearch<TUnit extends object>(
    ast: GroupASTNode,
    context: EvaluatorContext<TUnit>,
    initialScope?: AvailabilityFilterScope,
): { filter(units: TUnit[]): TUnit[]; matchingText(unit: TUnit): string[] } {
    const root = isComplexQuery(ast) && hasFilterNodes(ast, 'unique') ? scopeUniqueBranches(ast) : ast;
    const evaluation = prepareASTNode(root, context, initialScope);
    const candidateIds = context.getIndexedUnitIds && context.getIndexedFilterValues
        ? getIndexedCandidateIdsForNode(root, context, initialScope)
        : null;
    const isInactive = ast.children.length === 0
        || (!hasFilterNodes(ast) && !(context.matchesText && hasTextNodes(ast)));
    return {
        filter: units => isInactive ? units : units.filter(unit =>
            (candidateIds === null || candidateIds.has(context.getUnitId(unit))) && evaluation.matches(unit)),
        matchingText: evaluation.matchingText,
    };
}

function hasFilterNodes(node: ASTNode, field?: string): boolean {
    return node.type === 'filter' ? !field || node.token.field === field
        : node.type === 'group' && node.children.some(child => hasFilterNodes(child, field));
}

function hasTextNodes(node: ASTNode): boolean {
    return node.type === 'text'
        || (node.type === 'group' && node.children.some(hasTextNodes));
}
