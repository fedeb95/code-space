package com.acme.core.model;

import java.util.ArrayList;
import java.util.List;

public class Order extends Entity implements Comparable<Order> {

    public enum Status { NEW("n"), PAID("p"), SHIPPED("s");
        private final String code;
        Status(String code) { this.code = code; }
        public String code() { return code; }
    }

    private final Customer customer;
    private final List<String> items = new ArrayList<>();
    private Status status = Status.NEW;
    private final Runnable hook = () -> System.out.println("record Foo(int x) {}");

    public Order(Customer customer) {
        this.customer = customer;
    }

    public void pay() {
        if (status == Status.NEW) {
            status = Status.PAID;
        }
    }

    @Override
    public String describe() {
        return "Order of " + customer.name();
    }

    @Override
    public int compareTo(Order other) {
        return Long.compare(id, other.id);
    }
}
