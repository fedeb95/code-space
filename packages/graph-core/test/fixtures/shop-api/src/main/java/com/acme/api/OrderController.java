package com.acme.api;

import com.acme.api.dto.OrderDto;
import com.acme.core.model.*;
import com.acme.core.service.OrderService;
import static com.acme.core.model.Order.Status.PAID;

@SuppressWarnings("unused")
public class OrderController {
    private final OrderService service;

    public OrderController(OrderService service) {
        this.service = service;
    }

    public OrderDto create(String name, String email) {
        Order order = service.create(new Customer(name, email));
        return OrderDto.from(order);
    }

    public boolean isPaid(Order.Status s) {
        return s == PAID;
    }
}
