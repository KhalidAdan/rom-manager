// Comes in with @prisma/adapter-better-sqlite3, which ships no types for it.
// Specs only need to run migration files.
declare module "better-sqlite3" {
  export default class Database {
    constructor(file: string);
    exec(sql: string): this;
    close(): this;
  }
}
