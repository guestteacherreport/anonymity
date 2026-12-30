// Recording, chainable fake of the Supabase client. Every awaited query is
// logged and answered by globalThis.__t.answer(query) -> { data, error }.
export const supabase = {
  // rpc() calls are answered by globalThis.__t.rpc(name, args) -> { data, error }.
  async rpc(name, args) {
    globalThis.__t.rpcLog?.push({ name, args });
    return globalThis.__t.rpc(name, args);
  },
  from(table) {
    const query = { table, steps: [] };
    const proxy = new Proxy(function () {}, {
      get(_t, prop) {
        if (prop === "then") {
          return (resolve, reject) => {
            // By default the fake is a database without the teacher-link audit
            // table (school-year migration not applied). Set
            // globalThis.__t.correctionsInstalled to answer it like any other.
            if (table === "report_teacher_link_events" && !globalThis.__t.correctionsInstalled) {
              return Promise.resolve({ data: null, error: { code: "PGRST205", message: "no such table" } }).then(resolve, reject);
            }
            globalThis.__t.log.push(query);
            return Promise.resolve(globalThis.__t.answer(query)).then(resolve, reject);
          };
        }
        return (...args) => {
          query.steps.push([prop, ...args]);
          return proxy;
        };
      },
    });
    return proxy;
  },
};
