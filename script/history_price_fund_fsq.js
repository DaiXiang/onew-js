function buildInstrumentCacheKey(isin) {
    return `fsq_instr_${isin}`;
}

function decodeHtmlEntities(text) {
    if (text == null) {
        return "";
    }

    return `${text}`
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&quot;/gi, '"')
        .replace(/&apos;/gi, "'")
        .replace(/&#39;/gi, "'")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&#(\d+);/g, function(_, code) {
            let value = parseInt(code, 10);
            return Number.isNaN(value) ? _ : String.fromCharCode(value);
        })
        .replace(/&#x([0-9a-f]+);/gi, function(_, code) {
            let value = parseInt(code, 16);
            return Number.isNaN(value) ? _ : String.fromCharCode(value);
        });
}

function normalizeText(text) {
    return decodeHtmlEntities(text).replace(/\s+/g, " ").trim();
}

function stripHtmlTags(text) {
    if (text == null) {
        return "";
    }

    return normalizeText(`${text}`
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/<[^>]*>/g, " "));
}

function preprocessHtml(html) {
    if (html == null) {
        return "";
    }

    return `${html}`
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<table class="mention"[\s\S]*?<\/table>/gi, " ");
}

function looksLikeISIN(text) {
    let normalized = normalizeText(text).toUpperCase();
    return /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(normalized);
}

function extractCurrency(text) {
    let matches = normalizeText(text).toUpperCase().match(/\b[A-Z]{3}\b/g);
    if (matches == null || matches.length === 0) {
        return null;
    }
    return matches[matches.length - 1];
}

function getISINFromSymbol(symbol) {
    if (symbol == null) {
        return null;
    }

    let normalized = normalizeText(symbol).toUpperCase();
    if (!normalized.endsWith(".FUND")) {
        return null;
    }

    let isin = normalized.substring(0, normalized.length - 5);
    return looksLikeISIN(isin) ? isin : null;
}

function isLegacyProviderStock(stockId) {
    if (stockId == null || stockId === "") {
        return false;
    }

    return `${stockId}`.trim().startsWith("frs") || `${stockId}`.trim().startsWith("msf");
}

function normalizeComparableName(text) {
    return normalizeText(text)
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, " ")
        .replace(/\bFD\b/g, " FUND ")
        .replace(/\bGLBL\b/g, " GLOBAL ")
        .replace(/\bSTRAT\b/g, " STRATEGIC ")
        .replace(/\bEQ\b/g, " EQUITY ")
        .replace(/\s+/g, " ")
        .trim();
}

function tokenizeName(text) {
    let normalized = normalizeComparableName(text);
    if (normalized === "") {
        return [];
    }

    return normalized.split(" ").filter(function(token) {
        return token !== "" && (token.length > 1 || /^[A-Z]$/.test(token));
    });
}

function normalizeCurrency(currency) {
    if (currency == null) {
        return null;
    }

    let normalized = normalizeText(currency).toUpperCase();
    return normalized === "" ? null : normalized;
}

function isValidDateKey(text) {
    return typeof text === "string" && /^\d{4}-\d{2}-\d{2}$/.test(text);
}

function isWithinRange(dateKey, startDate, endDate) {
    if (startDate != null && startDate !== "" && dateKey < startDate) {
        return false;
    }
    if (endDate != null && endDate !== "" && dateKey > endDate) {
        return false;
    }
    return true;
}

function normalizePositiveNav(value) {
    if (value == null) {
        return null;
    }

    let text = `${value}`.replace(/,/g, "").trim();
    if (text === "" || text === "-") {
        return null;
    }

    // Accept a standalone positive decimal (e.g. "49.85") or decimal with trailing ISO currency
    // (e.g. "49.85 USD"), rejecting time strings such as "16:00".
    let match = text.match(/^([0-9]+(?:\.[0-9]+)?)(?:\s+[A-Za-z]{3})?$/);
    if (match == null || match[1] == null) {
        return null;
    }

    let numeric = Number(match[1]);
    if (!Number.isFinite(numeric) || numeric <= 0) {
        return null;
    }

    return match[1];
}

function convertDDMMYYYYToISO(dateText) {
    let match = normalizeText(dateText).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (match == null) {
        return null;
    }

    let day = parseInt(match[1], 10);
    let month = parseInt(match[2], 10);
    let year = parseInt(match[3], 10);
    if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1970) {
        return null;
    }

    return `${match[3]}-${match[2]}-${match[1]}`;
}

function formatLuxembourgTimestampToISO(timestampMs) {
    let ts = Number(timestampMs);
    if (!Number.isFinite(ts) || ts <= 0) {
        return null;
    }

    let date = new Date(ts);
    try {
        if (typeof Intl !== "undefined" && typeof Intl.DateTimeFormat === "function") {
            let formatted = new Intl.DateTimeFormat("en-CA", {
                timeZone: "Europe/Luxembourg",
                year: "numeric",
                month: "2-digit",
                day: "2-digit"
            }).format(date);
            if (isValidDateKey(formatted)) {
                return formatted;
            }
        }
    } catch (_) {
    }

    // Fundsquare VNI timestamps represent midnight Europe/Luxembourg (UTC+1/+2 -> 22:00Z or 23:00Z).
    // Adding 6 hours safely shifts midnight CET/CEST into the exact calendar date in UTC.
    let shifted = new Date(ts + 6 * 3600 * 1000);
    let y = shifted.getUTCFullYear();
    let m = `${shifted.getUTCMonth() + 1}`.padStart(2, "0");
    let d = `${shifted.getUTCDate()}`.padStart(2, "0");
    let fallback = `${y}-${m}-${d}`;
    return isValidDateKey(fallback) ? fallback : null;
}

function cacheInstrumentIdIfNeed(isin, instrumentId) {
    if (isin == null || isin === "" || instrumentId == null || instrumentId === "") {
        return;
    }
    $cache.savePersistent(buildInstrumentCacheKey(isin), `${instrumentId}`);
}

function getInstrumentIdFromStock(stock) {
    if (stock == null) {
        return null;
    }

    let stockId = stock.stockId == null ? "" : `${stock.stockId}`.trim();
    if (stockId.startsWith("fsq")) {
        let instrumentId = stockId.substring(3);
        return instrumentId === "" ? null : instrumentId;
    }

    let isin = getISINFromSymbol(stock.symbol);
    if (isin == null) {
        return null;
    }

    let cachedValue = $cache.getPersistent(buildInstrumentCacheKey(isin));
    return cachedValue == null || cachedValue === "" ? null : `${cachedValue}`.trim();
}

function extractInstrumentId(html) {
    let cleaned = preprocessHtml(html);
    let match = cleaned.match(/\/security\/(?:summary|price|histo-prices)\?idInstr=(\d+)/i);
    if (match == null || match[1] == null || match[1] === "") {
        return null;
    }
    return `${match[1]}`.trim();
}

function extractHistoricalPricesFromVniJson(raw, preferredCurrency, startDate, endDate) {
    if (raw == null || raw === "") {
        return {};
    }

    let payload;
    try {
        payload = JSON.parse(`${raw}`.trim());
    } catch (_) {
        return {};
    }

    if (payload == null || typeof payload !== "object") {
        return {};
    }

    let keys = Object.keys(payload);
    if (keys.length === 0) {
        return {};
    }

    let targetCurrency = normalizeCurrency(preferredCurrency);
    let selectedKey = null;
    if (targetCurrency != null) {
        for (const key of keys) {
            if (normalizeCurrency(key) === targetCurrency && Array.isArray(payload[key])) {
                selectedKey = key;
                break;
            }
        }
        // When a specific currency was requested, never substitute another currency's NAV series.
        if (selectedKey == null) {
            return {};
        }
    } else {
        for (const key of keys) {
            if (Array.isArray(payload[key])) {
                selectedKey = key;
                break;
            }
        }
    }

    if (selectedKey == null || !Array.isArray(payload[selectedKey])) {
        return {};
    }

    let navMap = {};
    for (const item of payload[selectedKey]) {
        if (item == null) {
            continue;
        }

        let dateKey = formatLuxembourgTimestampToISO(item.dtHrCalcVni);
        let nav = normalizePositiveNav(item.pxVniPart);
        if (dateKey == null || nav == null) {
            continue;
        }
        if (!isWithinRange(dateKey, startDate, endDate)) {
            continue;
        }

        if (navMap[dateKey] == null) {
            navMap[dateKey] = nav;
        }
    }

    return navMap;
}

function hasVniCurrencyMismatch(raw, preferredCurrency) {
    let targetCurrency = normalizeCurrency(preferredCurrency);
    if (targetCurrency == null || raw == null || raw === "") {
        return false;
    }
    let payload;
    try {
        payload = JSON.parse(`${raw}`.trim());
    } catch (_) {
        return false;
    }
    if (payload == null || typeof payload !== "object") {
        return false;
    }
    let arrayKeys = Object.keys(payload).filter(function(key) {
        return Array.isArray(payload[key]) && payload[key].length > 0;
    });
    if (arrayKeys.length === 0) {
        return false;
    }
    return !arrayKeys.some(function(key) {
        return normalizeCurrency(key) === targetCurrency;
    });
}

function extractHistoricalPricesFromPriceHtml(html, startDate, endDate, preferredCurrency) {
    let cleaned = preprocessHtml(html);
    let targetCurrency = normalizeCurrency(preferredCurrency);
    let navMap = {};
    let rowRegex = /<TR bgcolor=['"][^'"]*['"][^>]*>([\s\S]*?)<\/TR>/gi;
    let rowMatch;

    while ((rowMatch = rowRegex.exec(cleaned)) != null) {
        let cells = [];
        let cellRegex = /<TD[^>]*>([\s\S]*?)<\/TD>/gi;
        let cellMatch;
        while ((cellMatch = cellRegex.exec(rowMatch[1])) != null) {
            cells.push(cellMatch[1]);
        }

        if (cells.length < 2) {
            continue;
        }

        let dateKey = convertDDMMYYYYToISO(stripHtmlTags(cells[0]));
        if (dateKey == null || !isWithinRange(dateKey, startDate, endDate)) {
            continue;
        }

        // /security/price puts [date, time, currency, nav] in cells[0..3];
        // /security/histo-prices puts [date, "49.85 USD"] in cells[0..1].
        let rowCurrency = null;
        let nav = null;
        if (cells.length >= 4) {
            rowCurrency = extractCurrency(stripHtmlTags(cells[2]));
            nav = normalizePositiveNav(stripHtmlTags(cells[3]));
        } else {
            rowCurrency = extractCurrency(stripHtmlTags(cells[1]));
            nav = normalizePositiveNav(stripHtmlTags(cells[1]));
        }

        if (targetCurrency != null && rowCurrency != null && rowCurrency !== targetCurrency) {
            continue;
        }

        if (nav != null && navMap[dateKey] == null) {
            navMap[dateKey] = nav;
        }
    }

    return navMap;
}

function parseSearchCandidates(html) {
    let cleaned = preprocessHtml(html);
    let candidates = [];
    let rowRegex = /<TR bgcolor=['"][^'"]*['"][^>]*>([\s\S]*?)<\/TR>/gi;
    let rowMatch;

    while ((rowMatch = rowRegex.exec(cleaned)) != null) {
        let row = rowMatch[1];
        if (row.indexOf("/security/summary?idInstr=") < 0) {
            continue;
        }

        let instrumentMatch = row.match(/idInstr=(\d+)/i);
        if (instrumentMatch == null || instrumentMatch[1] == null) {
            continue;
        }

        let cells = [];
        let cellRegex = /<TD[^>]*>([\s\S]*?)<\/TD>/gi;
        let cellMatch;
        while ((cellMatch = cellRegex.exec(row)) != null) {
            cells.push(cellMatch[1]);
        }

        if (cells.length < 5) {
            continue;
        }

        let isin = stripHtmlTags(cells[0]).toUpperCase();
        let name = stripHtmlTags(cells[1]);
        let currency = extractCurrency(cells[4]);
        if (!looksLikeISIN(isin) || name === "") {
            continue;
        }

        candidates.push({
            instrumentId: `${instrumentMatch[1]}`,
            isin: isin,
            name: name,
            currency: currency
        });
    }

    return candidates;
}

function scoreCandidate(candidate, stock) {
    let candidateName = normalizeComparableName(candidate.name);
    let targetName = normalizeComparableName(stock.name);
    if (candidateName === "") {
        return -1;
    }

    let score = 0;
    if (targetName !== "") {
        if (candidateName === targetName) {
            score += 1000;
        }
        if (candidateName.indexOf(targetName) >= 0 || targetName.indexOf(candidateName) >= 0) {
            score += 200;
        }

        let candidateTokens = new Set(tokenizeName(candidate.name));
        for (const token of tokenizeName(stock.name)) {
            if (!candidateTokens.has(token)) {
                continue;
            }
            score += token.length === 1 ? 5 : 20;
        }
    }

    let stockCurrency = normalizeCurrency(stock.currency);
    let candidateCurrency = normalizeCurrency(candidate.currency);
    if (stockCurrency != null && candidateCurrency != null && stockCurrency === candidateCurrency) {
        score += 100;
    }

    let isin = getISINFromSymbol(stock.symbol);
    if (isin != null && candidate.isin === isin) {
        score += 500;
    }

    return score;
}

function hasExplicitCurrencyMismatch(candidate, stock) {
    let stockCurrency = normalizeCurrency(stock == null ? null : stock.currency);
    let candidateCurrency = normalizeCurrency(candidate == null ? null : candidate.currency);
    return stockCurrency != null && candidateCurrency != null && stockCurrency !== candidateCurrency;
}

function pickBestCandidate(candidates, stock) {
    if (candidates.length === 0) {
        return null;
    }

    let expectedISIN = getISINFromSymbol(stock == null ? null : stock.symbol);
    let eligibleCandidates = candidates.filter(function(candidate) {
        if (hasExplicitCurrencyMismatch(candidate, stock)) {
            return false;
        }
        if (expectedISIN != null && candidate.isin !== expectedISIN) {
            return false;
        }
        return true;
    });
    if (eligibleCandidates.length === 0) {
        return null;
    }
    if (eligibleCandidates.length === 1) {
        return eligibleCandidates[0];
    }

    let bestCandidate = null;
    let bestScore = -1;
    for (const candidate of eligibleCandidates) {
        let score = scoreCandidate(candidate, stock);
        if (score > bestScore) {
            bestScore = score;
            bestCandidate = candidate;
        }
    }

    if (bestCandidate != null && bestScore > 0) {
        return bestCandidate;
    }

    let stockCurrency = normalizeCurrency(stock.currency);
    if (stockCurrency != null) {
        let currencyMatches = eligibleCandidates.filter(function(candidate) {
            return normalizeCurrency(candidate.currency) === stockCurrency;
        });
        if (currencyMatches.length === 1) {
            return currencyMatches[0];
        }
    }

    return null;
}

function resolveInstrumentId(isin, completion) {
    if (isin == null || isin === "") {
        completion(null);
        return;
    }

    let cachedValue = $cache.getPersistent(buildInstrumentCacheKey(isin));
    if (cachedValue != null && cachedValue !== "") {
        completion(`${cachedValue}`.trim());
        return;
    }

    let request = HTTPRequest.createWithBaseUrl("https://www.fundsquare.net/search-results")
        .params({
            "ajaxContentView": "renderContent",
            "search": isin,
            "isISIN": "O",
            "lang": "EN",
            "fastSearch": "O"
        })
        .header("Accept", "text/html")
        .get();

    HTTPClient.create()
        .request(request)
        .onCompletion(function(resp) {
            if (resp == null || resp.error != null || resp.data == null || resp.data === "") {
                completion(null);
                return;
            }

            let instrumentId = extractInstrumentId(resp.data);
            if (instrumentId != null && instrumentId !== "") {
                cacheInstrumentIdIfNeed(isin, instrumentId);
            }
            completion(instrumentId);
        });
}

function resolveInstrumentIdByName(stock, completion) {
    let keyword = normalizeText(stock == null ? null : stock.name);
    if (keyword === "") {
        completion(null, null);
        return;
    }

    let request = HTTPRequest.createWithBaseUrl("https://www.fundsquare.net/search-results")
        .params({
            "ajaxContentView": "renderContent",
            "search": keyword,
            "isISIN": "N",
            "lang": "EN",
            "fastSearch": "O"
        })
        .header("Accept", "text/html")
        .get();

    HTTPClient.create()
        .request(request)
        .onCompletion(function(resp) {
            if (resp == null || resp.error != null || resp.data == null || resp.data === "") {
                completion(null, null);
                return;
            }

            let candidate = pickBestCandidate(parseSearchCandidates(resp.data), stock);
            if (candidate == null) {
                completion(null, null);
                return;
            }

            cacheInstrumentIdIfNeed(candidate.isin, candidate.instrumentId);
            completion(candidate.instrumentId, candidate.isin);
        });
}

function requestPriceHtmlFallback(symbol, isin, instrumentId, preferredCurrency, startDate, endDate, resultDict, completion) {
    let request = HTTPRequest.createWithBaseUrl("https://www.fundsquare.net/security/price")
        .params({
            "idInstr": instrumentId
        })
        .header("Accept", "text/html")
        .get();

    HTTPClient.create()
        .request(request)
        .onCompletion(function(resp) {
            if (resp != null && resp.error == null && resp.data != null && resp.data !== "") {
                let navMap = extractHistoricalPricesFromPriceHtml(resp.data, startDate, endDate, preferredCurrency);
                if (Object.keys(navMap).length > 0) {
                    resultDict[symbol] = navMap;
                    cacheInstrumentIdIfNeed(isin, instrumentId);
                }
            }
            completion();
        });
}

function requestHistoryByInstrumentId(stock, isin, instrumentId, startDate, endDate, resultDict, completion) {
    let symbol = `${stock.symbol}`.trim();
    let request = HTTPRequest.createWithBaseUrl(`https://www.fundsquare.net/Fundsquare/application/vni/${instrumentId}`)
        .header("Accept", "application/json, text/plain, */*")
        .get();

    HTTPClient.create()
        .request(request)
        .onCompletion(function(resp) {
            if (resp != null && resp.error == null && resp.data != null && resp.data !== "") {
                let navMap = extractHistoricalPricesFromVniJson(resp.data, stock.currency, startDate, endDate);
                if (Object.keys(navMap).length > 0) {
                    resultDict[symbol] = navMap;
                    cacheInstrumentIdIfNeed(isin, instrumentId);
                    completion();
                    return;
                }
                if (hasVniCurrencyMismatch(resp.data, stock.currency)) {
                    completion();
                    return;
                }
            }

            requestPriceHtmlFallback(symbol, isin, instrumentId, stock.currency, startDate, endDate, resultDict, completion);
        });
}

function requestHistoryPrice(stock, startDate, endDate, resultDict, completion) {
    let symbol = `${stock.symbol}`.trim();
    let instrumentId = getInstrumentIdFromStock(stock);
    let isin = getISINFromSymbol(symbol);

    if (instrumentId != null && instrumentId !== "") {
        requestHistoryByInstrumentId(stock, isin, instrumentId, startDate, endDate, resultDict, completion);
        return;
    }

    if (isin == null) {
        resolveInstrumentIdByName(stock, function(resolvedInstrumentId, resolvedISIN) {
            if (resolvedInstrumentId == null || resolvedInstrumentId === "") {
                completion();
                return;
            }

            requestHistoryByInstrumentId(stock, resolvedISIN, resolvedInstrumentId, startDate, endDate, resultDict, completion);
        });
        return;
    }

    resolveInstrumentId(isin, function(resolvedInstrumentId) {
        if (resolvedInstrumentId == null || resolvedInstrumentId === "") {
            // Never fall back to loose name search when the symbol specifies an ISIN,
            // as name search can resolve a different share class / ISIN with wrong NAV.
            completion();
            return;
        }

        requestHistoryByInstrumentId(stock, isin, resolvedInstrumentId, startDate, endDate, resultDict, completion);
    });
}

function requestByStocks(stocks, startDate, endDate, resultDict, completion) {
    if (stocks.length === 0) {
        completion();
        return;
    }

    let pending = stocks.length;
    function onRequestFinished() {
        pending--;
        if (pending === 0) {
            completion();
        }
    }

    for (const stock of stocks) {
        requestHistoryPrice(stock, startDate, endDate, resultDict, onRequestFinished);
    }
}

function isMyStock(stock) {
    if (stock == null || stock.symbol == null || stock.symbol === "") {
        return false;
    }

    if (!`${stock.symbol}`.trim().toUpperCase().endsWith(".FUND")) {
        return false;
    }

    let stockId = stock.stockId == null ? "" : `${stock.stockId}`.trim();
    if (stockId.startsWith("fsq")) {
        return true;
    }
    if (isLegacyProviderStock(stockId)) {
        return getISINFromSymbol(stock.symbol) != null;
    }

    return true;
}

function main() {
    let stocks = $argument.get("stocks");
    let startDate = $argument.get("startDate");
    let endDate = $argument.get("endDate");

    if (stocks == null || stocks.length === 0) {
        $callback.onNext({});
        $callback.onCompletion();
        return;
    }

    let normalizedStart = isValidDateKey(startDate) ? startDate : "";
    let normalizedEnd = isValidDateKey(endDate) ? endDate : "";
    let myStocks = [];
    let seen = {};
    for (const stock of stocks) {
        if (!isMyStock(stock)) {
            continue;
        }
        let symbol = `${stock.symbol}`.trim();
        if (seen[symbol]) {
            continue;
        }
        seen[symbol] = true;
        myStocks.push(stock);
    }

    if (myStocks.length === 0) {
        $callback.onNext({});
        $callback.onCompletion();
        return;
    }

    let resultDict = {};
    requestByStocks(myStocks, normalizedStart, normalizedEnd, resultDict, function() {
        $callback.onNext(resultDict);
        $callback.onCompletion();
    });
}
