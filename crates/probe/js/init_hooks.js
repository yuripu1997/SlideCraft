(() => {
  window.__HTML2PPT_CHARTS__ = new WeakMap();

  function wrapEcharts(ec) {
    if (!ec || ec.__html2ppt_wrapped__) return ec;
    const origInit = ec.init;
    if (typeof origInit === 'function') {
      ec.init = function(dom, ...rest) {
        const instance = origInit.apply(this, [dom, ...rest]);
        if (instance && typeof instance.setOption === 'function' && dom) {
          const origSetOption = instance.setOption;
          instance.setOption = function(opt, ...optRest) {
            try {
              const prev = dom.__html2ppt_chart_opt__ || {};
              dom.__html2ppt_chart_opt__ = Object.assign({}, prev, JSON.parse(JSON.stringify(opt)));
            } catch (_) {
              dom.__html2ppt_chart_opt__ = opt;
            }
            return origSetOption.apply(this, [opt, ...optRest]);
          };
        }
        return instance;
      };
    }
    ec.__html2ppt_wrapped__ = true;
    return ec;
  }

  let _echarts = window.echarts;
  Object.defineProperty(window, 'echarts', {
    configurable: true,
    enumerable: true,
    get() { return _echarts; },
    set(val) { _echarts = wrapEcharts(val); }
  });

  let _Chart = window.Chart;
  Object.defineProperty(window, 'Chart', {
    configurable: true,
    enumerable: true,
    get() { return _Chart; },
    set(Val) {
      if (typeof Val === 'function' && !Val.__html2ppt_wrapped__) {
        const ProxyChart = new Proxy(Val, {
          construct(target, args, newTarget) {
            const instance = Reflect.construct(target, args, newTarget);
            try {
              const ctxOrEl = args[0];
              const canvas = ctxOrEl && ctxOrEl.canvas ? ctxOrEl.canvas : ctxOrEl;
              if (canvas && args[1]) {
                canvas.__html2ppt_chartjs_cfg__ = JSON.parse(JSON.stringify(args[1]));
              }
            } catch (_) {}
            return instance;
          }
        });
        ProxyChart.__html2ppt_wrapped__ = true;
        _Chart = ProxyChart;
      } else {
        _Chart = Val;
      }
    }
  });
})();
