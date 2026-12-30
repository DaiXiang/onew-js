function getFxQuoteCurrency(symbol) {
    if (symbol == null) {
        return null;
    }

    let text = `${symbol}`.trim().toUpperCase();
    if (text.length < 6) {
        return null;
    }

    let currency = text.slice(-3);
    return /^[A-Z]{3}$/.test(currency) ? currency : null;
}

function inferHkCurrency(symbol, name) {
    if (symbol == null || name == null) {
        return "HKD";
    }

    let code = `${symbol}`.trim();
    let normalizedName = `${name}`.trim().toUpperCase();

    if (normalizedName.endsWith("-U")) {
        return "USD";
    }
    if (code.startsWith("8") && normalizedName.endsWith("R")) {
        return "CNH";
    }
    return "HKD";
}

function inferCnStockCurrency(symbol2, symbol) {
    if (symbol2 == null || symbol == null) {
        return null;
    }

    let marketCode = `${symbol2}`.trim().toLowerCase();
    let code = `${symbol}`.trim();

    // B股：沪B(900xxx)=USD，深B(200xxx)=HKD
    if (marketCode.startsWith("sh") && code.startsWith("900")) {
        return "USD";
    }
    if (marketCode.startsWith("sz") && code.startsWith("200")) {
        return "HKD";
    }

    // 其余沪深股票默认按人民币
    if (marketCode.startsWith("sh") || marketCode.startsWith("sz")) {
        return "CNY";
    }
    return null;
}

function resolveClosedFundMarket(symbol) {
    if (symbol == null) {
        return "OF";
    }

    let code = `${symbol}`.trim();
    // 公募基础设施 REITs 均为场内上市封闭基金：沪市 508xxx (.SH)，深市 180xxx (.SZ)
    if (/^508\d{3}$/.test(code)) {
        return "SH";
    }
    if (/^180\d{3}$/.test(code)) {
        return "SZ";
    }
    return "OF";
}

function setCurrencyIfNeed(stock, currency) {
    if ($app.apiLevel >= 5 && currency != null) {
        stock.currency = currency;
    }
}

function search() {
    let keyword = $argument.get("keyword");
    let name = `suggestdata_${Date.now()}`;
    let baseUrl = "https://suggest3.sinajs.cn/suggest/key=" + encodeURIComponent(keyword) + "&name=" + name;

    let request = HTTPRequest.createWithBaseUrl(baseUrl)
    HTTPClient.create()
        .request(request)
        .onCompletion(function(resp) {
            if (resp.error != null) {
                $callback.onError(JSError.create(resp.error.code, resp.error.message));
                return;
            }
            if (resp.data === "") {
                $callback.onNext(null);
                $callback.onCompletion();
                return;
            }

            eval(resp.data);
            handleResult(eval(name))
        });
}

function handleResult(result) {
    if (result == undefined || result === "") {
        $callback.onNext(null);
        $callback.onCompletion();
        return;
    }

    var stocks = [];
    var cachedStock = {};
    var list = result.split(";");
    for (var index = 0; index < list.length; index++) {
        let item = list[index];
        if (!item) {
            continue;
        }
        let itemData = item.split(",");
        if (itemData.length < 5) {
            continue;
        }
        let type = itemData[1];
        let symbol = itemData[2];
        let symbol2 = itemData[3] || "";
        let name = itemData[4];
        if (!symbol) {
            continue;
        }

        let stock = null;
        if (type == 41) { // 美股
            stock = Stock.create(`${symbol.toUpperCase()}.US`, name);
            setCurrencyIfNeed(stock, "USD");
        } else if (type == 31) { // 港股
            stock = Stock.create(`${symbol}.HK`, name);
            setCurrencyIfNeed(stock, inferHkCurrency(symbol, name));
        } else if (symbol2.startsWith("sh") || symbol2.startsWith("sz") || symbol2.startsWith("of")) { // 上证/深证/场外基金
            stock = Stock.create(`${symbol}.${symbol2.slice(0, 2).toUpperCase()}`, name);
            setCurrencyIfNeed(stock, inferCnStockCurrency(symbol2, symbol));
        } else if (type == 26) { // 封闭基金
            let market = resolveClosedFundMarket(symbol);
            let fullSymbol = market === "OF" ? `${symbol}.OF` : `${symbol}.${market}`;
            stock = Stock.create(fullSymbol, name);
            if (market === "SH" || market === "SZ") {
                setCurrencyIfNeed(stock, "CNY");
            }
        } else if (type == 71) { // 外汇
            stock = Stock.create(`${symbol.toUpperCase()}.FX`, name);
            setCurrencyIfNeed(stock, getFxQuoteCurrency(symbol));
        } else if (type == 86) { // CFD差价合约
            stock = Stock.create(`${symbol.toUpperCase()}.CFD`, name);
        } else if (type == 87) { // 期货
            stock = Stock.create(`${symbol.toUpperCase()}.FUT`, name);
        }

        if (stock != null) {
            let dedupKey = `${stock.symbol}`.toUpperCase();
            if (cachedStock[dedupKey] == "1") { // 已处理
                continue;
            }
            cachedStock[dedupKey] = "1";
            stocks.push(stock);
        }
    }

    $callback.onNext(stocks);
    $callback.onCompletion();
}

function main() {
    search();
}
