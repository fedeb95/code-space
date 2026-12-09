package com.acme.core.service;

import com.acme.core.model.*;
import java.util.Map;
import java.util.HashMap;

public class DefaultOrderService implements OrderService {
    private final Map<Long, Order> store = new HashMap<>();

    @Override
    public Order create(Customer customer) {
        Order o = new Order(customer);
        store.put(o.getId(), o);
        return o;
    }

    @Override
    public void pay(Order order) {
        order.pay();
        new Thread(new Runnable() {
            @Override public void run() { log("paid"); }
        }).start();
    }

    private static void log(String msg) {
        System.out.println(msg);
    }
}
