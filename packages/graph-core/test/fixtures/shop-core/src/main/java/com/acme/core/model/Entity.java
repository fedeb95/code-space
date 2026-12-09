package com.acme.core.model;

/** Base di tutte le entità. class Fake {} nel commento non deve contare. */
public abstract class Entity {
    protected long id;

    public long getId() { return id; }

    public abstract String describe();
}
