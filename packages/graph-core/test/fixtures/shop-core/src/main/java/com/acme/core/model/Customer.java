package com.acme.core.model;

public record Customer(String name, String email) {
    public Customer {
        if (name == null) throw new IllegalArgumentException("name");
    }
    public String display() { return name + " <" + email + ">"; }
}
