import { describe, it, expect } from "vitest";
import { draftFilename, validTicket, listForDraft, sameTicket } from "./draftTickets";

const first={name:"paper.txt",size:3,receipt:"10000000-0000-4000-8000-000000000000"};
const other={name:"notes.md",size:4,receipt:"20000000-0000-4000-8000-000000000000"};
describe("tab-local draft attachment handoff",()=>{
  it("binds name, size and upload nonce and maps only explicitly selected items",()=>{
    expect(validTicket(first)).toBe(true);
    for(const v of [{...first,name:other.name},{...first,size:other.size},{...first,receipt:other.receipt},null]){
      expect(sameTicket(first,v)).toBe(false);
    }
    expect(listForDraft([], [first,other])).toEqual([]);
    expect(listForDraft([other.name], [first,other])).toEqual([other]);
    expect(listForDraft([other.name,first.name], [first,other])).toEqual([other,first]);
  });
  it("fails closed on unbound names, case duplicates, Unicode collisions and repeated receipts",()=>{
    expect(listForDraft(["old.md"], [first,other])).toBeUndefined();
    for(const [a,b] of [["same","same"],["same","Same"],["é","e\u0301"]]){
      expect(listForDraft([a,b],[{...first,name:a},{...other,name:b}])).toBeUndefined();
    }
    expect(listForDraft([first.name,other.name],[first,{...other,receipt:first.receipt}])).toBeUndefined();
    expect(validTicket({...first,size:0.5})).toBe(false);
    expect(validTicket({...first,receipt:"not-enough"})).toBe(false);
  });
  it("accepts plain names only, including the UTF-8 byte limit",()=>{
    expect(draftFilename("图".repeat(85))).toBe(true);
    for(const name of [".","..",".hidden","trailing.","a/b","a\\b","\u202e.txt","a:b"," b","图".repeat(86)]){
      expect(draftFilename(name)).toBe(false);
    }
  });
});
