// Small Node SQLite adapter for running the Worker locally; hosted production uses D1 or Turso.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";

/**
 * Loads ordered SQL migrations from the drizzle directory.
 * @returns {Array<{name: string, sql: string}>}
 */
export function loadMigrations(){
 return fs.readdirSync(new URL("./drizzle/",import.meta.url))
  .filter(x=>x.endsWith(".sql"))
  .sort()
  .map(name=>({name,sql:fs.readFileSync(new URL("./drizzle/"+name,import.meta.url),"utf8")}));
}

/**
 * Opens a SQLite database, applies pending migrations, and returns a D1-compatible adapter.
 * @param {string} path
 * @param {Array<{name: string, sql: string}>|null} migrations
 */
export function openDatabase(path=":memory:",migrations=null){
 const db=new DatabaseSync(path);
 db.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY);");
 const list=migrations||loadMigrations();
 for(const {name,sql} of list){
   if(db.prepare("SELECT 1 FROM local_migrations WHERE name=?").get(name))continue;
   db.exec("BEGIN");
   try{db.exec(sql);db.prepare("INSERT INTO local_migrations(name) VALUES(?)").run(name);db.exec("COMMIT")}catch(e){db.exec("ROLLBACK");throw e}
 }
 const DB={prepare(sql){let args=[];return {bind(...a){args=a;return this},_run(){return db.prepare(sql).run(...args)},async run(){return this._run()},async first(){return db.prepare(sql).get(...args)},async all(){return {results:db.prepare(sql).all(...args)}}}},async batch(stmts){db.exec("BEGIN");try{const result=stmts.map(stmt=>stmt._run());db.exec("COMMIT");return result}catch(e){db.exec("ROLLBACK");throw e}}};
 return {DB,db};
}
