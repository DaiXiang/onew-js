function isMyStock(stock) {
    if (stock == null || stock.symbol == null || stock.symbol === "") {
        return false;
    }

    return `${stock.symbol}`.trim().toUpperCase().endsWith(".OF");
}

function extractFundCode(symbol) {
    if (symbol == null) {
        return null;
    }

    let normalized = `${symbol}`.trim().toUpperCase();
    if (!normalized.endsWith(".OF")) {
        return null;
    }

    let code = normalized.substring(0, normalized.length - 3).trim();
    return /^[0-9]{6}$/.test(code) ? code : null;
}

function isValidDateKey(text) {
    return typeof text === "string" && /^\d{4}-\d{2}-\d{2}$/.test(text);
}

function normalizePositiveNav(value) {
    if (value == null) {
        return null;
    }

    let text = `${value}`.trim();
    if (text === "") {
        return null;
    }

    let parsed = Number(text);
    if (!Number.isFinite(parsed) || parsed <= 0) {
        return null;
    }

    return text;
}

function parseJsonOrJsonp(raw) {
    if (raw == null || raw === "") {
        return null;
    }

    let trimmed = `${raw}`.trim();
    try {
        return JSON.parse(trimmed);
    } catch (_) {
        let match = trimmed.match(/^[a-zA-Z0-9_$.]+\s*\(([\s\S]*)\)\s*;?$/);
        if (match == null || match[1] == null) {
            return null;
        }
        try {
            return JSON.parse(match[1]);
        } catch (__) {
            return null;
        }
    }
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

function parseHistoryResponse(raw, startDate, endDate) {
    let payload = parseJsonOrJsonp(raw);
    if (payload == null || payload.Data == null || !Array.isArray(payload.Data.LSJZList)) {
        return { isValid: false, navMap: {}, totalCount: 0, itemCount: 0, pageSize: 0 };
    }
    if (payload.ErrCode != null && Number(payload.ErrCode) !== 0) {
        return { isValid: false, navMap: {}, totalCount: 0, itemCount: 0, pageSize: 0 };
    }

    let list = payload.Data.LSJZList;
    let navMap = {};
    for (const item of list) {
        if (item == null) {
            continue;
        }

        let dateKey = item.FSRQ == null ? "" : `${item.FSRQ}`.trim();
        let nav = normalizePositiveNav(item.DWJZ);
        if (!isValidDateKey(dateKey) || nav == null) {
            continue;
        }
        if (!isWithinRange(dateKey, startDate, endDate)) {
            continue;
        }

        navMap[dateKey] = nav;
    }

    let totalCount = Number(payload.TotalCount);
    if (!Number.isFinite(totalCount) || totalCount < 0) {
        totalCount = list.length;
    }

    let responsePageSize = Number(payload.PageSize);
    if (!Number.isFinite(responsePageSize) || responsePageSize <= 0) {
        responsePageSize = list.length;
    }

    return {
        isValid: true,
        navMap: navMap,
        totalCount: totalCount,
        itemCount: list.length,
        pageSize: responsePageSize
    };
}

function requestFundHistoryPage(symbol, fundCode, startDate, endDate, pageIndex, collected, completion) {
    let requestedPageSize = 40;
    let maxPages = 8;
    let params = {
        "fundCode": fundCode,
        "pageIndex": `${pageIndex}`,
        "pageSize": `${requestedPageSize}`
    };
    if (startDate != null && startDate !== "") {
        params["startDate"] = startDate;
    }
    if (endDate != null && endDate !== "") {
        params["endDate"] = endDate;
    }

    let request = HTTPRequest.createWithBaseUrl("https://api.fund.eastmoney.com/f10/lsjz")
        .params(params)
        .header("Referer", "https://fundf10.eastmoney.com/")
        .header("Accept", "application/json, text/plain, */*")
        .get();

    HTTPClient.create()
        .request(request)
        .onCompletion(function(resp) {
            if (resp == null || resp.error != null || resp.data == null || resp.data === "") {
                completion(false);
                return;
            }

            let parsed = parseHistoryResponse(resp.data, startDate, endDate);
            if (!parsed.isValid) {
                completion(false);
                return;
            }
            if ((pageIndex > 1 && parsed.itemCount === 0) || (parsed.itemCount === 0 && parsed.totalCount > 0)) {
                completion(false);
                return;
            }
            let addedCount = 0;
            for (const key of Object.keys(parsed.navMap)) {
                if (collected[key] == null) {
                    addedCount++;
                }
                collected[key] = parsed.navMap[key];
            }

            let effectivePageSize = parsed.pageSize > 0 ? parsed.pageSize : requestedPageSize;
            let fetchedSoFar = (pageIndex - 1) * effectivePageSize + parsed.itemCount;
            if (parsed.itemCount > 0 && addedCount > 0 && parsed.totalCount > fetchedSoFar) {
                if (pageIndex < maxPages) {
                    requestFundHistoryPage(symbol, fundCode, startDate, endDate, pageIndex + 1, collected, completion);
                    return;
                }
                // Exhausted page cap before receiving all pages -> treat as incomplete.
                completion(false);
                return;
            }

            completion(true);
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
        let symbol = `${stock.symbol}`.trim();
        let fundCode = extractFundCode(symbol);
        if (fundCode == null) {
            onRequestFinished();
            continue;
        }

        let collected = {};
        requestFundHistoryPage(symbol, fundCode, startDate, endDate, 1, collected, function(isComplete) {
            if (isComplete && Object.keys(collected).length > 0) {
                resultDict[symbol] = collected;
            }
            onRequestFinished();
        });
    }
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
